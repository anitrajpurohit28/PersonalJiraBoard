"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Task } from "../../lib/task-types";
import { requestJson } from "./api";
import { TaskModal } from "./TaskModal";

type GoogleEvent = { id: string; title: string; start: string; end: string; allDay: boolean; url?: string };
type CalendarStatus = {
  connected: boolean; canMirror: boolean;
  mirrorEnabled: boolean; mirrorPending: boolean; message?: string;
};
type CalendarRange = { from: string; to: string };

function calendarAction(action: string, fields: Record<string, unknown> = {}) {
  return requestJson("/api/calendar", { method: "POST", body: JSON.stringify({ action, ...fields }) });
}

export function useGoogleCalendar(visible: boolean, range: CalendarRange | null, tasks: readonly Task[] | null) {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [events, setEvents] = useState<GoogleEvent[]>([]);
  const [error, setError] = useState("");
  const [eventError, setEventError] = useState("");
  const [mirrorError, setMirrorError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const [eventRevision, setEventRevision] = useState(0);
  const [mirrorRevision, setMirrorRevision] = useState(0);
  const connected = Boolean(status?.connected), mirrorEnabled = Boolean(status?.mirrorEnabled);
  const from = range?.from, to = range?.to;

  // Use changes in the loaded board only to wake the worker. The server always
  // reconciles from the full saved workspace, never from browser-visible rows.
  const taskChanges = useMemo(() => tasks && JSON.stringify(tasks.filter((task) => task.scheduledFor)
    .sort((a, b) => a.id - b.id)
    .map(({ id, title, scheduledFor, scheduledTime, durationMinutes }) => [id, title, scheduledFor, scheduledTime, durationMinutes])), [tasks]);

  useEffect(() => {
    let stale = false;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const next: CalendarStatus = await requestJson("/api/calendar");
        if (stale) return;
        setStatus(next);
      } catch (error) {
        if (!stale && visible) setError(error instanceof Error ? error.message : "Unable to check Google Calendar.");
      } finally { checking = false; }
    }
    void check();
    const focused = () => { if (visible) void check(); };
    window.addEventListener("focus", focused);
    return () => { stale = true; window.removeEventListener("focus", focused); };
  }, [visible]);

  useEffect(() => {
    if (!visible || !connected || !from || !to) return;
    const controller = new AbortController();
    void requestJson("/api/calendar", { method: "POST", signal: controller.signal, body: JSON.stringify({
      action: "events",
      from: new Date(`${from}T00:00:00`).toISOString(),
      to: new Date(`${to}T00:00:00`).toISOString(),
    }) }).then((data) => {
      if (controller.signal.aborted) return;
      setEvents(data.events);
      setEventError(data.truncated ? "This view contains more Google events than can be shown at once." : "");
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setEvents([]);
      setEventError(error instanceof Error ? error.message : "Unable to load Google Calendar events.");
    });
    return () => { controller.abort(); };
  }, [visible, connected, from, to, eventRevision]);

  useEffect(() => {
    if (!connected || !mirrorEnabled || taskChanges === null) return;
    let stale = false;
    let attempts = 0;
    let timer: number | undefined;
    let running = false;
    function schedule(delay: number) {
      window.clearTimeout(timer);
      if (!stale) timer = window.setTimeout(() => void reconcile(), delay);
    }
    async function reconcile() {
      if (stale || running) return;
      running = true;
      setMirrorBusy(true);
      try {
        const next = await calendarAction("reconcile");
        if (stale) return;
        setMirrorError(typeof next.warning === "string" ? next.warning : "");
        setStatus((current) => current && { ...current, mirrorPending: Boolean(next.pending) });
        if (next.pending) {
          const delay = Number(next.retryAfterMs);
          if (Number.isFinite(delay) && delay > 0) {
            if (++attempts <= 3) schedule(Math.max(1000, Math.min(delay, 300000)));
          } else {
            attempts = 0;
            schedule(500);
          }
        }
      } catch (error) {
        if (stale) return;
        setMirrorError(error instanceof Error ? error.message : "Unable to sync scheduled tasks to Google Calendar.");
        const code = (error as { status?: number }).status;
        if ((!code || code === 429 || code >= 500) && ++attempts <= 3) schedule(15000 * 2 ** (attempts - 1));
      } finally {
        running = false;
        if (!stale) setMirrorBusy(false);
      }
    }
    const online = () => { attempts = 0; schedule(100); };
    window.addEventListener("online", online);
    schedule(300);
    return () => { stale = true; window.clearTimeout(timer); window.removeEventListener("online", online); };
  }, [connected, mirrorEnabled, taskChanges, mirrorRevision]);

  async function importCredentials(file: File, calendarId: string) {
    setBusy(true); setError("");
    try {
      if (file.size > 32_768) throw new Error("Choose a Google credentials JSON file smaller than 32 KB.");
      const credentials: unknown = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      const next: CalendarStatus = await calendarAction("configure", { credentials, calendarId: calendarId.trim() || undefined });
      setStatus(next);
      setEvents([]);
      setEventError("");
      setMirrorError("");
      setEventRevision((value) => value + 1);
      setMirrorRevision((value) => value + 1);
      return true;
    } catch (error) {
      setError(error instanceof SyntaxError ? "Choose a valid Google credentials JSON file."
        : error instanceof Error ? error.message : "Unable to import Google Calendar credentials.");
      return false;
    } finally { setBusy(false); }
  }

  async function setMirroring(enabled: boolean) {
    setBusy(true); setError(""); setMirrorError("");
    try {
      setStatus(await calendarAction("mirror-setting", { enabled }));
      setMirrorBusy(false);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to change Google Calendar task sync."); }
    finally { setBusy(false); }
  }

  async function disconnect() {
    setBusy(true); setError("");
    try {
      await calendarAction("disconnect");
      setStatus(await requestJson("/api/calendar"));
      setEvents([]); setEventError(""); setMirrorError(""); setMirrorBusy(false);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to disconnect Google Calendar."); }
    finally { setBusy(false); }
  }

  return {
    events, connected, canMirror: Boolean(status?.canMirror), mirrorEnabled, mirrorPending: mirrorEnabled && Boolean(status?.mirrorPending),
    error: error || status?.message || mirrorError || eventError,
    busy, mirrorBusy: mirrorEnabled && mirrorBusy, importCredentials, setMirroring, disconnect,
    refreshEvents: () => setEventRevision((value) => value + 1), syncTasks: () => setMirrorRevision((value) => value + 1),
  };
}

export function GoogleCalendarControl({ calendar }: { calendar: ReturnType<typeof useGoogleCalendar> }) {
  const [open, setOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [calendarId, setCalendarId] = useState("");
  function close() {
    setOpen(false);
    setReplacing(false);
    setFile(null);
    setCalendarId("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (file && await calendar.importCredentials(file, calendarId)) {
      setReplacing(false);
      setFile(null);
      setCalendarId("");
    }
  }
  return <>
    <button type="button" onClick={() => setOpen(true)}>Google Calendar{calendar.connected ? " · Connected" : ""}</button>
    {open ? <TaskModal title="Google Calendar" onClose={close} busy={calendar.busy} compact>
      {calendar.error ? <p className="notice error" role="alert">{calendar.error}</p> : null}
      {!calendar.connected || replacing ? <form className="google-calendar-setup" onSubmit={submit}>
        <p>Import a Google service account key for a calendar shared with it, or an already-authorized user credentials file.</p>
        <label>Google credentials JSON<input type="file" accept=".json,application/json" required disabled={calendar.busy}
          onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
        <label>Calendar ID for a service account
          <input type="text" value={calendarId} maxLength={254} autoComplete="off" disabled={calendar.busy}
            placeholder="Google Calendar → Settings → Integrate calendar" onChange={(event) => setCalendarId(event.target.value)} />
        </label>
        <details>
          <summary>Set up a shared calendar</summary>
          <ol>
            <li>Enable the Calendar API in Google Cloud and download a service account JSON key.</li>
            <li>Create a separate Google calendar and share it with the service account’s email. Give it permission to make changes to events.</li>
            <li>Copy the Calendar ID from <strong>Integrate calendar</strong>. Leave this field blank if the ID is already in the file.</li>
          </ol>
        </details>
        <button type="submit" className="primary" disabled={calendar.busy || !file}>{calendar.busy ? "Connecting…" : "Import and sync"}</button>
      </form> : <section className="google-mirror" aria-label="Google Calendar task sync">
        <h3>Sync scheduled tasks</h3>
        <p className="muted">Task titles and schedules sync to the connected Google task calendar. Moves and clears update events automatically.</p>
        {calendar.mirrorEnabled ? <p role="status">{calendar.mirrorBusy ? "Syncing scheduled tasks…" : calendar.mirrorPending ? "Task changes are waiting to sync." : "Task sync is on."}</p> : null}
        {!calendar.canMirror ? <p className="muted">Replace the read-only credentials to turn on task sync.</p> : null}
        <div className="item-actions google-mirror-actions">
          {calendar.canMirror ? <button type="button" className={calendar.mirrorEnabled ? undefined : "primary"} disabled={calendar.busy}
            onClick={() => void calendar.setMirroring(!calendar.mirrorEnabled)}>{calendar.mirrorEnabled ? "Turn off task sync" : "Turn on task sync"}</button> : null}
          {calendar.mirrorEnabled ? <button type="button" disabled={calendar.busy || calendar.mirrorBusy}
            onClick={calendar.syncTasks}>Sync tasks now</button> : null}
        </div>
      </section>}
      <div className="form-actions google-mirror-actions">
        {calendar.connected && !replacing ? <button type="button" disabled={calendar.busy} onClick={() => setReplacing(true)}>Replace credentials</button> : null}
        {calendar.connected && !replacing ? <button type="button" disabled={calendar.busy} onClick={() => void calendar.disconnect()}>Disconnect</button> : null}
        {calendar.connected && !replacing ? <button type="button" disabled={calendar.busy} onClick={calendar.refreshEvents}>Refresh events</button> : null}
        <button type="button" disabled={calendar.busy} onClick={close}>Done</button>
      </div>
    </TaskModal> : null}
  </>;
}
