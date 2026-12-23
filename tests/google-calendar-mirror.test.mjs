import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GoogleCalendar } from "../local/google-calendar.mjs";

const client = { installed: { client_id: "123-example.apps.googleusercontent.com", client_secret: "test" } };
const readScope = "https://www.googleapis.com/auth/calendar.events.readonly";
const writeScopes = [
  readScope, "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
];
const timeZone = "America/New_York";
const sourceId = "f0bc40b6-a2fa-4b76-8095-82bbf3b7c594";
const task = {
  id: 17, title: "Calendar smoke task", scheduledFor: "2026-03-08", scheduledTime: "01:45", durationMinutes: 30,
  description: "Task notes stay in the board",
};
const snapshot = (revision, tasks = [task]) => ({ sourceId, revision, timeZone, tasks });
const status = (code) => new Response(null, { status: code });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "pjb-calendar-mirror-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const google = {
    account: "test-account@example.invalid",
    calendars: new Map(), events: new Map(), deleted: new Set(), calls: [],
    loseNextCalendarCreate: false, loseNextEventCreate: false,
  };
  const fetchImpl = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "oauth2.googleapis.com") {
      assert.equal(pathname, "/token");
      const requested = init.body.get("code") === "write" ? writeScopes : [readScope];
      return Response.json({ scope: requested.join(" "), access_token: "example-access", refresh_token: "example-refresh", expires_in: 3600 });
    }
    assert.equal(hostname, "www.googleapis.com");
    assert.equal(init.headers.Authorization, "Bearer example-access");
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    google.calls.push({ method, pathname, body });
    if (pathname === "/calendar/v3/users/me/calendarList") {
      assert.equal(method, "GET");
      return Response.json({ items: [{ id: google.account, primary: true }, ...google.calendars.values()] });
    }
    if (pathname === "/calendar/v3/calendars" && method === "POST") {
      const calendar = { id: `app-calendar-${google.calls.length}`, ...body };
      google.calendars.set(calendar.id, calendar);
      if (google.loseNextCalendarCreate) {
        google.loseNextCalendarCreate = false;
        throw new Error("Fixture lost the Calendar create response");
      }
      return Response.json(calendar);
    }
    const [, root, version, calendars, calendarId, events, eventId] = pathname.split("/");
    assert.deepEqual([root, version, calendars], ["calendar", "v3", "calendars"]);
    assert.match(calendarId, /^app-calendar-/);
    if (!google.calendars.has(calendarId)) return status(404);
    if (!events) return Response.json(google.calendars.get(calendarId));
    assert.equal(events, "events");
    if (method === "POST") {
      assert.match(body.id, /^[0-9a-v]{5,1024}$/);
      if (google.events.has(body.id) || google.deleted.has(body.id)) return status(409);
      google.events.set(body.id, body);
      if (google.loseNextEventCreate) {
        google.loseNextEventCreate = false;
        throw new Error("Fixture lost the event create response");
      }
      return Response.json(body);
    }
    const previous = google.events.get(eventId);
    if (!previous) return status(google.deleted.has(eventId) ? 410 : 404);
    switch (method) {
      case "GET": return Response.json(previous);
      case "PUT": {
        const next = { id: eventId, ...body };
        google.events.set(eventId, next);
        return Response.json(next);
      }
      case "DELETE":
        google.events.delete(eventId);
        google.deleted.add(eventId);
        return status(204);
      default: throw new Error("Unexpected Calendar fixture request");
    }
  };
  return { directory, google, open: () => new GoogleCalendar({ directory, fetchImpl }) };
}

async function start(calendar, credential, mirror = false) {
  const { url } = await calendar.start(credential, 4327, { mirror });
  const params = new URL(url).searchParams;
  assert.deepEqual(params.get("scope").split(" "), mirror ? writeScopes : [readScope]);
  return (code) => calendar.finish(new URLSearchParams({ code, state: params.get("state") }));
}

test("Google Calendar task export requires explicit consent and preserves identity across schedule changes and restarts", async (t) => {
  const { directory, google, open } = await fixture(t);
  let calendar = open();
  const readOnlyLogin = await start(calendar, client);
  await readOnlyLogin("read");
  assert.equal((await calendar.status()).canSignIn, true);
  assert.equal((await calendar.status()).canMirror, false);
  await assert.rejects(calendar.setMirroring(true), { status: 403 });
  assert.deepEqual(await calendar.reconcileTasks(snapshot(1)), { mirrorEnabled: false, pending: false, changed: 0 });
  assert.equal(google.calls.length, 0);

  const denied = await start(calendar, undefined, true);
  await assert.rejects(denied("read"), { status: 403 });
  assert.equal((await calendar.status()).connected, true);
  assert.equal((await calendar.status()).mirrorEnabled, false);
  const writeLogin = await start(calendar, undefined, true);
  await writeLogin("write");
  assert.equal((await calendar.status()).mirrorEnabled, true);
  assert.deepEqual(google.calls.map(({ method }) => method), ["GET"]);
  assert.deepEqual(await calendar.reconcileTasks(snapshot(1)), { mirrorEnabled: true, pending: false, changed: 1 });
  assert.equal(google.calendars.size, 1);
  assert.equal([...google.calendars.values()][0].summary, "Personal Jira Board");
  assert.equal(google.events.size, 1);
  const id = [...google.events.keys()][0];
  assert.deepEqual(google.events.get(id), {
    id, summary: task.title, start: { dateTime: "2026-03-08T06:45:00.000Z", timeZone },
    end: { dateTime: "2026-03-08T07:15:00.000Z", timeZone },
    extendedProperties: { private: { personalJiraBoard: id } },
  });

  calendar = open();
  const before = google.calls.length;
  const renamedAndMoved = { ...task, title: "Moved board task", scheduledFor: "2026-03-12", scheduledTime: "14:00", durationMinutes: 45 };
  assert.equal((await calendar.reconcileTasks(snapshot(2, [renamedAndMoved]))).changed, 1);
  assert.deepEqual(google.calls.slice(before).map(({ method }) => method), ["PUT"]);
  assert.equal(google.events.get(id).summary, renamedAndMoved.title);
  assert.equal(google.events.get(id).start.dateTime, "2026-03-12T18:00:00.000Z");

  await calendar.reconcileTasks(snapshot(3, [{ ...renamedAndMoved, scheduledTime: null, durationMinutes: null }]));
  assert.deepEqual(google.events.get(id).start, { date: "2026-03-12" });
  assert.deepEqual(google.events.get(id).end, { date: "2026-03-13" });
  assert.doesNotMatch(await readFile(join(directory, "google-calendar-mirrors.json"), "utf8"), /Moved board task|test-account|Task notes/);
  await calendar.reconcileTasks(snapshot(4, []));
  assert.equal(google.events.size, 0);
  assert.equal(google.deleted.has(id), true);
  const cleared = google.calls.length;
  assert.equal((await calendar.reconcileTasks(snapshot(3))).changed, 0);
  await assert.rejects(calendar.reconcileTasks({ ...snapshot(5), sourceId: "177292aa-46bd-41c4-94eb-07335aceead7" }), { status: 409 });
  assert.equal(google.calls.length, cleared);

  await calendar.reconcileTasks(snapshot(5));
  assert.equal(google.events.size, 1);
  assert.equal(google.events.has(id), false, "an explicitly cleared event ID should not be reused");
  assert.equal((await calendar.setMirroring(false)).mirrorEnabled, false);
  const paused = google.calls.length;
  assert.equal((await calendar.reconcileTasks(snapshot(6, []))).changed, 0);
  assert.equal(google.events.size, 1);
  assert.equal(google.calls.length, paused);
});

test("Google Calendar recovers lost create responses without duplicating calendars or events", async (t) => {
  const { google, open } = await fixture(t);
  let calendar = open();
  await (await start(calendar, client, true))("write");
  google.loseNextCalendarCreate = true;
  await assert.rejects(calendar.reconcileTasks(snapshot(1)), { status: 502 });
  assert.equal(google.calendars.size, 1);
  assert.equal(google.events.size, 0);
  assert.equal((await calendar.status()).mirrorPending, true);
  calendar = open();
  google.loseNextEventCreate = true;
  await assert.rejects(calendar.reconcileTasks(snapshot(1)), { status: 502 });
  assert.equal(google.calendars.size, 1);
  assert.equal(google.events.size, 1);
  calendar = open();
  assert.equal((await calendar.status()).mirrorPending, true);
  assert.deepEqual(await calendar.reconcileTasks(snapshot(1)), { mirrorEnabled: true, pending: false, changed: 1 });
  assert.equal((await calendar.status()).mirrorPending, false);
  assert.equal(google.events.size, 1);

  // A missing secondary calendar invalidates its stored event receipts. Its
  // replacement is provisioned only after Google confirms the calendar is gone.
  const [oldCalendarId] = google.calendars.keys();
  google.calendars.delete(oldCalendarId);
  google.events.clear();
  await assert.rejects(calendar.reconcileTasks(snapshot(2, [{ ...task, title: "Renamed" }])), { status: 503 });
  assert.equal(google.calendars.size, 0);
  assert.deepEqual(await calendar.reconcileTasks(snapshot(2, [{ ...task, title: "Renamed" }])), { mirrorEnabled: true, pending: false, changed: 1 });
  assert.equal(google.calendars.size, 1);
  assert.equal(google.events.size, 1);
  assert.equal([...google.events.values()][0].summary, "Renamed");
});

test("Google Calendar task export resumes large snapshots without repeating prior rows", async (t) => {
  const { google, open } = await fixture(t);
  const calendar = open();
  await (await start(calendar, client, true))("write");
  const tasks = Array.from({ length: 31 }, (_, id) => ({ ...task, id: id + 1 }));
  const batch = snapshot(1, tasks);
  assert.deepEqual(await calendar.reconcileTasks(batch), { mirrorEnabled: true, pending: true, changed: 30 });
  assert.equal((await calendar.status()).mirrorPending, true);
  assert.deepEqual(await calendar.reconcileTasks(batch), { mirrorEnabled: true, pending: false, changed: 1 });
  assert.equal(google.events.size, 31);
  const completed = google.calls.length;
  assert.equal((await calendar.reconcileTasks(snapshot(2, tasks))).changed, 0);
  assert.equal(google.calls.length, completed);
});
