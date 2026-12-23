import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultTaskDurationMinutes, readTaskSchedule } from "../lib/task-schedule.mjs";

export const calendarApi = "https://www.googleapis.com/calendar/v3";
export const calendarTitle = "Personal Jira Board";
const dayMs = 86400000;
const batchLimit = 30;
const batchTimeMs = 25000;
const fail = (message, status) => Object.assign(new Error(message), { status });
const checksum = (value) => createHash("sha256").update(value).digest("hex");

export async function ownedCalendars(send) {
  const url = new URL(calendarApi + "/users/me/calendarList");
  url.search = new URLSearchParams({
    minAccessRole: "owner", showHidden: "true", fields: "nextPageToken,items(id,primary,description)",
  });
  const items = [];
  const seenTokens = new Set();
  do {
    const response = await send(url);
    if (!response.ok) throw fail("Google Calendar could not read the calendars on this account.", response.status);
    const page = await response.json();
    items.push(...(page.items || []));
    if (!page.nextPageToken) return items;
    if (seenTokens.has(page.nextPageToken)) throw fail("Google Calendar could not finish listing calendars.", 502);
    seenTokens.add(page.nextPageToken);
    url.searchParams.set("pageToken", page.nextPageToken);
  } while (true);
}

function timeInZone(day, time, formatter) {
  const requested = Date.parse(day + "T" + time + ":00Z");
  const localEpoch = (instant) => {
    const fields = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
    return Date.parse(`${fields.year.padStart(4, "0")}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}:00Z`);
  };
  const offsets = [requested - dayMs, requested + dayMs].map((instant) => localEpoch(instant) - instant);
  const options = offsets.map((offset) => requested - offset).sort((a, b) => a - b);
  // Choose the earlier instant in a fall-back fold and advance by the gap in spring.
  return options.find((instant) => localEpoch(instant) === requested)
    ?? options.find((instant) => localEpoch(instant) > requested);
}

function taskEvent(task, timeZone, formatter) {
  const { scheduledFor, scheduledTime, durationMinutes } = readTaskSchedule(task);
  if (!Number.isSafeInteger(task.id) || task.id < 1 || typeof task.title !== "string" || !task.title.trim() || !scheduledFor) {
    throw fail("A scheduled task has incomplete Calendar details.", 400);
  }
  const summary = task.title.trim().slice(0, 500);
  if (!scheduledTime) {
    const next = new Date(Date.parse(scheduledFor) + dayMs).toISOString().slice(0, 10);
    return { summary, start: { date: scheduledFor }, end: { date: next } };
  }
  const start = timeInZone(scheduledFor, scheduledTime, formatter);
  if (!Number.isFinite(start)) throw fail("A scheduled time could not be placed in Google Calendar.", 400);
  return {
    summary,
    start: { dateTime: new Date(start).toISOString(), timeZone },
    end: { dateTime: new Date(start + (durationMinutes ?? defaultTaskDurationMinutes) * 60000).toISOString(), timeZone },
  };
}

function parseSnapshot({ tasks, sourceId, revision, timeZone }) {
  if (!Array.isArray(tasks) || !Number.isSafeInteger(revision) || revision < 1 ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sourceId || "") ||
      typeof timeZone !== "string") throw fail("Google Calendar needs a complete saved task snapshot.", 400);
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch { throw fail("This board uses an unsupported time zone.", 400); }
  const events = new Map();
  for (const task of tasks) {
    if (!task || events.has(String(task.id))) throw fail("Google Calendar needs unique saved task IDs.", 400);
    events.set(String(task.id), taskEvent(task, timeZone, formatter));
  }
  return { events, sourceId, revision, timeZone };
}

function eventId(state, taskId, generation) {
  // Google Calendar permits base32hex IDs. Hex is a valid subset.
  return "pjb" + checksum(`${state.marker}:${state.sourceId}:${taskId}:${generation}`);
}

function ownedEvent(event, id) {
  return event?.extendedProperties?.private?.personalJiraBoard === id;
}

const calendarURL = (id) => calendarApi + "/calendars/" + encodeURIComponent(id);
const eventsURL = (id) => calendarURL(id) + "/events";
const eventURL = (calendarId, id) => eventsURL(calendarId) + "/" + encodeURIComponent(id);
const isMissing = (response) => [404, 410].includes(response.status);
const requestJSON = (method, data, extraHeaders) => ({
  method, body: JSON.stringify(data), headers: { "Content-Type": "application/json", ...extraHeaders },
});

const sharedCalendarUnavailable = () => fail(
  "Google could not open the shared calendar. Check its Calendar ID, enable the Google Calendar API, and share the calendar with the service account.", 403,
);

export async function verifySharedCalendar(calendarId, send) {
  const url = new URL(eventsURL(calendarId));
  url.search = new URLSearchParams({ maxResults: "1", fields: "accessRole" });
  const response = await send(url);
  if (response.status === 403 || response.status === 404) throw sharedCalendarUnavailable();
  if (!response.ok) throw fail("Google Calendar could not verify the shared calendar. Try again.", response.status);
  const info = await response.json().catch(() => null);
  if (info?.accessRole !== "writer" && info?.accessRole !== "owner") {
    throw fail("Share the calendar with the service account and grant Make changes to events.", 403);
  }
}

async function readBoardEvent(calendarId, id, send) {
  const response = await send(eventURL(calendarId, id));
  if (isMissing(response)) return null;
  if (!response.ok) throw fail("Google Calendar could not verify the synced task.", response.status);
  const event = await response.json();
  if (event.status === "cancelled") return null;
  if (!ownedEvent(event, id)) throw fail("The calendar already has a different event with the synced task's ID.", 409);
  return event;
}

const ifMatch = (event) => typeof event?.etag === "string" ? { "If-Match": event.etag } : undefined;

async function checkCalendarAfterMissing(calendarId, send) {
  const calendar = await send(calendarURL(calendarId));
  if (isMissing(calendar)) {
    throw Object.assign(fail("The Google task calendar was removed. Sync will recreate it.", 503), { calendarMissing: true });
  }
  if (!calendar.ok) throw fail("Google Calendar could not verify the task calendar.", calendar.status);
}

export class GoogleCalendarMirror {
  constructor(directory) {
    this.directory = directory;
    this.file = join(directory, "google-calendar-mirrors.json");
    this.accounts = {};
  }

  load() {
    this.loaded ||= readFile(this.file, "utf8").then(JSON.parse).then((accounts) => {
      if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) throw new Error("Invalid calendar store");
      this.accounts = accounts;
    }).catch((error) => {
      if (error.code !== "ENOENT") throw fail("The saved Google Calendar task sync state could not be read.", 500);
    });
    return this.loaded;
  }

  async save() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temp = this.file + ".tmp";
    await writeFile(temp, JSON.stringify(this.accounts), { mode: 0o600 });
    await rename(temp, this.file);
  }

  async setState(account, state) {
    const previous = this.accounts[account];
    this.accounts[account] = state;
    try { await this.save(); }
    catch (error) {
      if (previous) this.accounts[account] = previous;
      else delete this.accounts[account];
      throw error;
    }
    return state;
  }

  async identifyAccount(clientId, send) {
    const primary = (await ownedCalendars(send)).find((calendar) => calendar.primary && calendar.id);
    if (!primary) throw fail("Google Calendar could not identify the primary calendar for this account.", 403);
    return checksum(JSON.stringify([clientId, primary.id]));
  }

  async identifySharedCalendar(calendarId) {
    await this.load();
    const account = checksum(JSON.stringify(["shared calendar", calendarId]));
    if (this.accounts[account]) return account;
    return Object.keys(this.accounts).find((key) => this.accounts[key]?.calendarId === calendarId) || account;
  }

  async ensureCalendar(account, state, timeZone, send) {
    if (state.calendarId) return state;
    const marker = "Synced from Personal Jira Board. Board ID: " + state.marker;
    const existing = (await ownedCalendars(send)).find((entry) => !entry.primary && entry.id && entry.description === marker);
    if (existing) return this.setState(account, { ...state, calendarId: existing.id, calendarAttemptAt: null });
    if (state.calendarAttemptAt && Date.now() - state.calendarAttemptAt < 30000) {
      throw fail("Waiting for Google Calendar to confirm creation of the task calendar.", 503);
    }
    state = await this.setState(account, { ...state, calendarAttemptAt: Date.now() });
    const response = await send(calendarApi + "/calendars", requestJSON("POST", { summary: calendarTitle, description: marker, timeZone }));
    if (!response.ok) {
      if (response.status < 500) await this.setState(account, { ...state, calendarAttemptAt: null });
      throw fail("Google could not create the Personal Jira Board calendar.", response.status);
    }
    const calendar = await response.json();
    if (typeof calendar.id !== "string" || !calendar.id || calendar.id === "primary") {
      throw fail("Google Calendar did not confirm the task calendar.", 502);
    }
    return this.setState(account, { ...state, calendarId: calendar.id, calendarAttemptAt: null });
  }

  async putEvent(state, id, values, known, send, shared) {
    const body = { ...values, extendedProperties: { private: { personalJiraBoard: id } } };
    const url = eventURL(state.calendarId, id) + "?sendUpdates=none";
    const previous = known && shared ? await readBoardEvent(state.calendarId, id, send) : null;
    if (known && (!shared || previous)) {
      const update = await send(url, requestJSON("PUT", body, ifMatch(previous)));
      if (update.ok) return true;
      if (!isMissing(update)) throw fail("Google could not update a scheduled task.", update.status);
    }
    const create = await send(eventsURL(state.calendarId) + "?sendUpdates=none", requestJSON("POST", { id, ...body }));
    if (create.ok) return true;
    if (isMissing(create)) {
      if (shared) throw sharedCalendarUnavailable();
      await checkCalendarAfterMissing(state.calendarId, send);
    }
    if (create.status !== 409) throw fail("Google could not create an event for a scheduled task.", create.status);
    const existing = await readBoardEvent(state.calendarId, id, send);
    if (!existing) return false;
    const update = await send(url, requestJSON("PUT", body, shared ? ifMatch(existing) : undefined));
    if (isMissing(update)) return false;
    if (!update.ok) throw fail("Google could not update a scheduled task.", update.status);
    return true;
  }

  async reconcile(account, payload, send, { calendarId } = {}) {
    await this.load();
    const { events, sourceId, revision, timeZone } = parseSnapshot(payload);
    let state = this.accounts[account];
    if (state?.sourceId && state.sourceId !== sourceId) {
      throw fail("This Google task calendar belongs to another saved board. Your calendar was kept unchanged.", 409);
    }
    if (calendarId && state?.calendarId && state.calendarId !== calendarId) {
      throw fail("This saved Google connection is configured for a different calendar.", 409);
    }
    if (revision < (state?.revision || 0)) return { changed: 0, pending: Boolean(state.pending) };
    state ||= { marker: randomUUID(), sourceId, calendarId: calendarId || null, entries: {} };
    const desired = new Map([...events].map(([id, event]) => [id, { event, signature: checksum(JSON.stringify(event)) }]));
    const updates = [...desired].filter(([id, { signature }]) => state.entries[id]?.signature !== signature);
    const deletions = Object.entries(state.entries).filter(([id, record]) => !record.removed && !desired.has(id));
    if (!updates.length && !deletions.length) {
      if (state.revision !== revision || state.pending) await this.setState(account, { ...state, revision, pending: false });
      return { changed: 0, pending: false };
    }
    state = await this.setState(account, { ...state, revision, pending: true });
    if (calendarId) {
      await verifySharedCalendar(calendarId, send);
      if (state.calendarId !== calendarId) state = await this.setState(account, { ...state, calendarId });
    } else state = await this.ensureCalendar(account, state, timeZone, send);
    let changed = 0;
    const stopAfter = Date.now() + batchTimeMs;
    const batchReady = () => changed >= batchLimit || (changed > 0 && Date.now() >= stopAfter);
    for (const [id, { event, signature }] of updates) {
      if (batchReady()) return { changed, pending: true };
      const previous = state.entries[id];
      let generation = (previous?.generation || 0) + (previous?.removed ? 1 : 0);
      let done = false;
      for (let attempt = 0; attempt < 2; attempt++, generation++) {
        // Keep the receipt before the network call. If the response was lost,
        // the next attempt uses the same event ID and does not make a duplicate.
        const known = previous?.generation === generation && Boolean(previous?.signature);
        const record = { generation, signature: null };
        state = await this.setState(account, { ...state, entries: { ...state.entries, [id]: record } });
        try {
          done = await this.putEvent(state, eventId(state, id, generation), event, known, send, Boolean(calendarId));
        } catch (error) {
          if (error.calendarMissing) await this.setState(account, { ...state, calendarId: null, calendarAttemptAt: null, entries: {} });
          throw error;
        }
        if (done) {
          state = await this.setState(account, { ...state, entries: { ...state.entries, [id]: { generation, signature } } });
          changed++;
          break;
        }
      }
      if (!done) throw fail("Google Calendar did not confirm the scheduled task event.", 503);
    }
    for (const [id, record] of deletions) {
      if (batchReady()) return { changed, pending: true };
      const idOnCalendar = eventId(state, id, record.generation);
      const existing = calendarId ? await readBoardEvent(state.calendarId, idOnCalendar, send) : null;
      if (!calendarId || existing) {
        const deleted = await send(eventURL(state.calendarId, idOnCalendar) + "?sendUpdates=none", { method: "DELETE", headers: ifMatch(existing) });
        if (!deleted.ok && !isMissing(deleted)) throw fail("Google could not remove the event for an unscheduled task.", deleted.status);
      }
      state = await this.setState(account, { ...state, entries: { ...state.entries, [id]: { generation: record.generation, removed: true } } });
      changed++;
    }
    await this.setState(account, { ...state, pending: false });
    return { changed, pending: false };
  }

  pending(account) {
    return Boolean(account && this.accounts[account]?.pending);
  }
}
