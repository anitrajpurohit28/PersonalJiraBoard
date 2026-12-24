import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configurationId, helperProtocolVersion, localSettings, storageNamespace } from "../config/settings.mjs";
import { migrateWindowsStorage } from "./storage-paths.mjs";
import { JiraConnection } from "./jira-connection.mjs";
import { AppUpdater } from "./app-updates.mjs";
import { GoogleCalendar } from "./google-calendar.mjs";
import { MAX_ATTACHMENT_BYTES } from "../lib/jira-fields.mjs";

async function readJson(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw Object.assign(new Error("JSON required."), { status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_ATTACHMENT_BYTES * 1.4 + 1024 * 1024) throw Object.assign(new Error("The request is too large."), { status: 413 });
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid JSON."), { status: 400 }); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Object.assign(new Error("A JSON object is required."), { status: 400 });
  return value;
}

export function createJiraHelperServer(broker = new JiraConnection(), updater = new AppUpdater(), calendar = new GoogleCalendar()) {
  return createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const origin = request.headers.origin;
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host || "") || (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      response.writeHead(403); response.end(JSON.stringify({ error: "Local app requests only." })); return;
    }
    try {
      const pathname = new URL(request.url, "http://localhost").pathname;
      let result;
      if (request.method === "GET" && pathname === "/api/jira/app-update-status") result = { ...broker.publicStatus(), ...updater.status() };
      else if (request.method === "GET" && pathname === "/api/jira/app-update-wait") {
        const connection = new AbortController();
        const abort = () => connection.abort();
        response.once("close", abort);
        try {
          const installRequest = await updater.waitForInstall(connection.signal);
          if (connection.signal.aborted) return;
          result = { configId: configurationId, protocolVersion: helperProtocolVersion, installRequest };
        } finally { response.off("close", abort); }
      }
      else if (request.method === "POST" && ["/api/jira/app-update-check", "/api/jira/app-update-prepare", "/api/jira/app-update-forget",
        "/api/jira/app-update-install", "/api/jira/app-update-claim", "/api/jira/app-update-fail"].includes(pathname)) {
        if (origin && ![localSettings.desktopPort, localSettings.browserPort].includes(Number(new URL(origin).port))) throw Object.assign(new Error("Updates must come from this board."), { status: 403 });
        const payload = await readJson(request);
        let update;
        switch (pathname) {
          case "/api/jira/app-update-check": update = await updater.check(payload); break;
          case "/api/jira/app-update-forget": update = await updater.forget(); break;
          case "/api/jira/app-update-prepare": update = await updater.prepare(payload.version); break;
          case "/api/jira/app-update-install": update = await updater.requestInstall(payload.jobId); break;
          case "/api/jira/app-update-claim": update = updater.claimInstall(payload.jobId); break;
          case "/api/jira/app-update-fail": update = updater.failInstall(payload.jobId); break;
        }
        result = { ...broker.publicStatus(), ...update };
      }
      else if (request.method === "GET" && pathname === "/api/jira/status") result = await broker.status();
      else if (request.method === "POST" && pathname === "/api/jira/local-mode") result = await broker.changeLocalMode(await readJson(request));
      else if (request.method === "GET" && pathname === "/api/jira/calendar-status") result = { ...broker.publicStatus(), calendar: await calendar.status() };
      else if (request.method === "GET" && pathname === "/api/calendar/callback") {
        const query = new URL(request.url, "http://localhost").searchParams;
        const completed = await calendar.finish(query).then(() => true, () => false);
        response.writeHead(completed ? 200 : 400, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
          "Referrer-Policy": "no-referrer",
        });
        response.end(completed
          ? "<!doctype html><meta charset=utf-8><title>Calendar connected</title><p>Google Calendar is connected. Return to Personal Jira Board.</p>"
          : "<!doctype html><meta charset=utf-8><title>Calendar connection incomplete</title><p>Return to Personal Jira Board to check your connection and try again.</p>");
        return;
      }
      else if (request.method === "POST" && ["/api/jira/calendar-configure", "/api/jira/calendar-connect", "/api/jira/calendar-events", "/api/jira/calendar-disconnect",
        "/api/jira/calendar-mirror-setting", "/api/jira/calendar-reconcile"].includes(pathname)) {
        const payload = await readJson(request);
        let data;
        switch (pathname) {
          case "/api/jira/calendar-configure": data = await calendar.configure(payload.credentials, { calendarId: payload.calendarId }); break;
          case "/api/jira/calendar-connect": data = await calendar.start(payload.client, request.socket.localPort, { mirror: payload.mirror === true }); break;
          case "/api/jira/calendar-events": data = await calendar.events(payload); break;
          case "/api/jira/calendar-mirror-setting": data = await calendar.setMirroring(payload.enabled); break;
          case "/api/jira/calendar-reconcile": data = await calendar.reconcileTasks(payload); break;
          case "/api/jira/calendar-disconnect": data = await calendar.disconnect(); break;
        }
        result = { ...broker.publicStatus(), calendar: data };
      }
      else if (request.method === "POST" && pathname === "/api/jira/pause") result = broker.pause();
      else if (request.method === "POST" && pathname === "/api/jira/disconnect") result = broker.disconnect();
      else if (request.method === "POST" && pathname.startsWith("/api/jira/")) {
        const action = pathname.slice("/api/jira/".length);
        if (!["areas-init", "areas-assign", "tags-init", "tags-upsert", "tags-delete", "tags-assign", "connect", "issues", "create-meta", "edit-meta", "create", "update", "schedule", "undo-board-action", "delete", "bulk", "details", "comment-add", "comment-edit", "comment-delete", "attachment-add", "attachment-delete", "attachment-content", "link-add", "link-delete", "queue", "queue-retry", "queue-discard"].includes(action)) throw Object.assign(new Error("Not found."), { status: 404 });
        const payload = request.headers["content-length"] === "0" || (!request.headers["content-length"] && !request.headers["transfer-encoding"]) ? {} : await readJson(request);
        result = action === "connect" ? await broker.connect(payload) : await broker.command(action, payload);
      } else { response.writeHead(404); result = { error: "Not found." }; }
      response.end(JSON.stringify(result));
    } catch (error) {
      response.writeHead(error.status || 502);
      response.end(JSON.stringify({ error: error.message || "Unable to reach Jira.", ...(error.uncertain ? { uncertain: true } : {}) }));
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  migrateWindowsStorage(storageNamespace);
  const broker = new JiraConnection();
  const server = createJiraHelperServer(broker);
  server.on("error", (error) => { console.error(`Jira helper: ${error.message}`); process.exitCode = 1; });
  server.listen(localSettings.helperPort, localSettings.helperHost, () => console.log(`Direct Jira API connection ready on ${localSettings.helperPort}.`));
  function shutdown() { broker.disconnect(); server.closeAllConnections(); server.close(() => process.exit(0)); }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
