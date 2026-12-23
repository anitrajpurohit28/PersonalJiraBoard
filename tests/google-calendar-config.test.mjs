import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GoogleCalendar } from "../local/google-calendar.mjs";

const chosenCalendar = "board-123@group.calendar.google.com";
const range = { from: "2026-12-21T00:00:00Z", to: "2026-12-24T00:00:00Z" };
const sourceId = "11111111-1111-4111-8111-111111111111";
const task = { id: 1, title: "Check invoices", scheduledFor: "2026-12-22", scheduledTime: null, durationMinutes: 30 };
const snapshot = (revision, tasks = [task]) => ({ sourceId, revision, timeZone: "UTC", tasks });

test("a service-account JSON syncs only the selected shared calendar, persists and refreshes without browser sign-in", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pjb-shared-calendar-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const key = {
    type: "service_account", client_email: "task-board@example-project.iam.gserviceaccount.com",
    private_key: privateKey, private_key_id: "a".repeat(40), calendar_id: chosenCalendar,
    token_uri: "https://unused.example.invalid/token",
  };
  const appointment = { id: "other", summary: "Existing Google event", start: { date: "2026-12-22" }, end: { date: "2026-12-23" } };
  const events = new Map([[appointment.id, appointment]]);
  const methods = [];
  const marked = new Set();
  let tokenRequests = 0;
  let role = "reader";
  const calendarPath = "/calendar/v3/calendars/" + encodeURIComponent(chosenCalendar) + "/events";
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    if (parsed.href === "https://oauth2.googleapis.com/token") {
      tokenRequests++;
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(init.body.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
      const [header, data, signature] = init.body.get("assertion").split(".");
      const decode = (encoded) => JSON.parse(Buffer.from(encoded, "base64url").toString());
      assert.deepEqual(decode(header), { alg: "RS256", typ: "JWT", kid: key.private_key_id });
      const claims = decode(data);
      assert.equal(claims.iss, key.client_email);
      assert.equal(claims.scope, "https://www.googleapis.com/auth/calendar.events");
      assert.equal(claims.aud, parsed.href);
      assert.equal(claims.exp - claims.iat, 3600);
      assert.equal(claims.sub, undefined);
      assert.ok(verify("RSA-SHA256", Buffer.from(header + "." + data), publicKey, Buffer.from(signature, "base64url")));
      return Response.json({ access_token: "service-access", expires_in: 3600 });
    }
    assert.equal(parsed.origin, "https://www.googleapis.com");
    assert.equal(init.headers.Authorization, "Bearer service-access");
    assert.ok(parsed.pathname === calendarPath || parsed.pathname.startsWith(calendarPath + "/"));
    const method = init.method || "GET";
    if (parsed.searchParams.get("fields") === "accessRole") return Response.json({ accessRole: role });
    const id = parsed.pathname.slice(calendarPath.length + 1);
    if (method === "GET" && !id) return Response.json({ items: [...events.values()] });
    methods.push(method);
    if (method === "POST") {
      const event = JSON.parse(init.body);
      assert.equal(event.extendedProperties.private.personalJiraBoard, event.id);
      events.set(event.id, { ...event, etag: '"fixture-etag"' });
      marked.add(event.id);
      return Response.json(event);
    }
    if (method === "GET") return events.has(id) ? Response.json(events.get(id)) : new Response(null, { status: 404 });
    assert.equal(init.headers["If-Match"], '"fixture-etag"');
    assert.ok(marked.has(id) && id !== appointment.id);
    if (method === "PUT") {
      const event = JSON.parse(init.body);
      events.set(id, { ...event, id, etag: '"fixture-etag"' });
      return Response.json(event);
    }
    assert.equal(method, "DELETE");
    events.delete(id);
    return new Response(null, { status: 204 });
  };
  const open = () => new GoogleCalendar({ directory, fetchImpl });
  let calendar = open();
  await assert.rejects(calendar.configure(key, { calendarId: "primary" }), { status: 400 });
  assert.equal(tokenRequests, 0);
  await assert.rejects(calendar.configure(key), /grant Make changes to events/);
  assert.equal((await calendar.status()).connected, false);
  assert.equal(methods.length, 0);
  await assert.rejects(readFile(join(directory, "google-calendar.json")), { code: "ENOENT" });
  role = "writer";
  const status = await calendar.configure(key);
  assert.equal(status.connected, true);
  assert.equal(status.credentialType, "service_account");
  assert.equal(status.mirrorEnabled, true);
  assert.doesNotMatch(JSON.stringify(status), /service-access|PRIVATE KEY|example-project/);
  assert.equal((await calendar.reconcileTasks(snapshot(1))).changed, 1);
  assert.deepEqual(methods, ["POST"]);
  assert.deepEqual((await calendar.events(range)).events.map(({ id }) => id), [appointment.id]);
  const id = [...marked][0];

  calendar = open();
  assert.equal((await calendar.status()).mirrorEnabled, true);
  assert.equal((await calendar.reconcileTasks(snapshot(2, [{ ...task, scheduledFor: "2026-12-23" }]))).changed, 1);
  assert.equal(tokenRequests, 3, "a restart refreshed the stored key through the token endpoint");
  assert.equal(events.get(id).start.date, "2026-12-23");
  assert.deepEqual(methods, ["POST", "GET", "PUT"]);
  assert.equal((await calendar.reconcileTasks(snapshot(3, []))).changed, 1);
  assert.deepEqual([...events.keys()], [appointment.id]);
  assert.deepEqual(methods, ["POST", "GET", "PUT", "GET", "DELETE"]);

  await calendar.reconcileTasks(snapshot(4));
  const replacementId = [...marked].at(-1);
  events.set(replacementId, { ...appointment, id: replacementId });
  await assert.rejects(calendar.reconcileTasks(snapshot(5, [])), /different event/);
  assert.equal(methods.at(-1), "GET");
  assert.equal(events.get(replacementId).summary, appointment.summary);
});

test("an authorized-user JSON requires actual calendar permissions and keeps the existing connection on setup failure", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pjb-authorized-calendar-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const clientId = "example-desktop.apps.googleusercontent.com";
  const clientSecret = "desktop-secret";
  const refreshToken = "refresh-token";
  const client = {
    type: "authorized_user", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken,
    token_uri: "https://unused.example.invalid/token",
  };
  const scopes = [
    "https://www.googleapis.com/auth/calendar.events.readonly",
    "https://www.googleapis.com/auth/calendar.app.created",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  ];
  const calls = [];
  const open = () => new GoogleCalendar({ directory, fetchImpl: async (url, init) => {
    const parsed = new URL(url);
    calls.push(parsed.href);
    if (parsed.origin === "https://oauth2.googleapis.com") {
      assert.equal(parsed.href, "https://oauth2.googleapis.com/token");
      assert.equal(init.body.get("client_id"), clientId);
      assert.equal(init.body.get("client_secret"), clientSecret);
      assert.equal(init.body.get("grant_type"), "refresh_token");
      const refresh = init.body.get("refresh_token");
      assert.ok([refreshToken, "readonly"].includes(refresh));
      return Response.json({ access_token: refresh + "-access", expires_in: 3600, scope: (refresh === "readonly" ? scopes.slice(0, 1) : scopes).join(" ") });
    }
    assert.equal(parsed.origin, "https://www.googleapis.com");
    assert.equal(init.headers.Authorization, "Bearer refresh-token-access");
    if (parsed.pathname === "/calendar/v3/users/me/calendarList") {
      return Response.json({ items: [{ id: "me@example.invalid", primary: true }] });
    }
    assert.equal(parsed.pathname, "/calendar/v3/calendars/primary/events");
    return Response.json({ items: [] });
  } });
  const calendar = open();
  await assert.rejects(calendar.configure({ installed: { client_id: clientId } }), /identifies the app/);
  assert.equal(calls.length, 0);
  const status = await calendar.configure(client);
  assert.equal(status.credentialType, "authorized_user");
  assert.equal(status.mirrorEnabled, true);
  assert.doesNotMatch(JSON.stringify(status), /desktop-secret|refresh-token/);
  const savedConnection = await readFile(join(directory, "google-calendar.json"), "utf8");
  await assert.rejects(calendar.configure({ ...client, refresh_token: "readonly" }), /needs Calendar event read/i);
  assert.equal(await readFile(join(directory, "google-calendar.json"), "utf8"), savedConnection);
  assert.equal((await calendar.status()).connected, true);
  assert.deepEqual((await open().events(range)).events, []);
});
