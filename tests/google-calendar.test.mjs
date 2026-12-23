import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GoogleCalendar } from "../local/google-calendar.mjs";
import { JiraConnection } from "../local/jira-connection.mjs";
import { createJiraHelperServer } from "../local/jira-server.mjs";
import { jiraFixture } from "./jira-fixture.mjs";

const client = { installed: { client_id: "123-example.apps.googleusercontent.com", client_secret: "test" } };

test("Google Calendar validates OAuth state and keeps tokens local while importing only read-only event fields", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pjb-calendar-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  let streaming;
  const calendar = new GoogleCalendar({ directory, fetchImpl: async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (options.method === "POST") return Response.json({ access_token: "example-access", refresh_token: "example-refresh", expires_in: 3600 });
    if (streaming) return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      streaming();
    });
    return Response.json({ items: [{ id: "a", summary: "Local smoke fixture", start: { date: "2026-12-22" }, end: { date: "2026-12-24" },
      description: "Ignore this field", htmlLink: "https://calendar.google.com/calendar/event?eid=example" }] });
  } });
  const authorization = new URL((await calendar.start(client, 4327)).url);
  assert.equal(authorization.origin, "https://accounts.google.com");
  assert.equal(authorization.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar.events.readonly");
  await assert.rejects(calendar.finish(new URLSearchParams({ state: "wrong", code: "bad" })), /did not match/);
  assert.equal(calls.length, 0);
  const callback = new URLSearchParams({ state: authorization.searchParams.get("state"), code: "example-code" });
  await calendar.finish(callback);
  await assert.rejects(calendar.finish(callback), /did not match/);
  const verifier = calls[0].options.body.get("code_verifier");
  assert.equal(authorization.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
  assert.equal(authorization.searchParams.get("redirect_uri"), "http://127.0.0.1:4327/api/calendar/callback");
  assert.equal((await calendar.status()).connected, true);
  assert.doesNotMatch(JSON.stringify(await calendar.status()), /example-access|example-refresh/);
  const range = { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" };
  const output = await calendar.events(range);
  assert.equal(calls[1].options.headers.Authorization, "Bearer example-access");
  assert.deepEqual(output.events, [{ id: "a", title: "Local smoke fixture", start: "2026-12-22", end: "2026-12-24", allDay: true,
    url: "https://calendar.google.com/calendar/event?eid=example" }]);
  const started = new Promise((resolve) => { streaming = resolve; });
  const inFlight = calendar.events(range);
  await started;
  const disconnected = calendar.disconnect();
  await assert.rejects(inFlight, /cancelled/);
  await disconnected;
  await assert.rejects(calendar.events(range), /Connect Google Calendar first/);
  assert.equal(calls.length, 3);
  await assert.rejects(readFile(join(directory, "google-calendar.json")), { code: "ENOENT" });
});


test("the local helper keeps Google Calendar available across Jira privacy changes", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pjb-calendar-privacy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = jiraFixture();
  const broker = new JiraConnection({
    workspace: fixture.makeWorkspace(), createClient: fixture.makeClient,
    loadToken: async () => ({ token: "fake-test-token", source: "test" }),
  });
  const googleCalls = [];
  const calendar = new GoogleCalendar({ directory, fetchImpl: async (url, options) => {
    googleCalls.push({ url: new URL(url), method: options.method || "GET", body: options.body });
    if (options.method === "POST") return Response.json({ access_token: "example-access", refresh_token: "example-refresh", expires_in: 3600 });
    return Response.json({ items: [{ id: "calendar-fake", summary: "Test appointment",
      start: { date: "2026-12-22" }, end: { date: "2026-12-23" } }] });
  } });
  const server = createJiraHelperServer(broker, undefined, calendar);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, data) => fetch(base + "/api/jira/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const range = { from: "2026-12-21T00:00:00Z", to: "2026-12-24T00:00:00Z" };
  try {
    assert.equal((await post("local-mode", { action: "enable" })).status, 200);
    assert.equal((await post("connect", {})).status, 409);
    assert.equal((await post("issues", { refresh: true })).status, 409);
    assert.equal((await post("create", { requestId: "11111111-1111-4111-8111-111111111111", fields: { summary: "Stays on this device" } })).status, 200);
    // Start Google authorization while local, and finish it after changing the Jira mode.
    const start = await post("calendar-connect", { client });
    assert.equal(start.status, 200);
    const url = new URL((await start.json()).calendar.url);
    const callback = new URL(url.searchParams.get("redirect_uri"));
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", "fixture-code");
    const held = await post("local-mode", { action: "leave", sync: false });
    assert.equal((await held.json()).syncMode, "held");
    assert.equal((await fetch(callback)).status, 200);

    for (const mode of ["held", "local"]) {
      if (mode === "local") assert.equal((await post("local-mode", { action: "enable" })).status, 200);
      const status = await fetch(base + "/api/jira/calendar-status").then((response) => response.json());
      assert.equal(status.syncMode, mode);
      assert.equal(status.calendar.connected, true);
      const events = await post("calendar-events", range);
      assert.equal(events.status, 200);
      assert.equal((await events.json()).calendar.events[0].title, "Test appointment");
      assert.equal((await post("issues", { refresh: true })).status, 409);
    }
    assert.equal(fixture.calls.length, 0, "Neither local editing nor Google Calendar should contact Jira");
    assert.deepEqual(googleCalls.map(({ url, method }) => [url.hostname, method]), [
      ["oauth2.googleapis.com", "POST"], ["www.googleapis.com", "GET"], ["www.googleapis.com", "GET"],
    ]);
    assert.ok(googleCalls.slice(1).every(({ body }) => body === undefined));
  } finally {
    broker.disconnect();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
