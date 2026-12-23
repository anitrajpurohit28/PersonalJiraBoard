import { readTaskSchedule } from "./task-schedule.mjs";

const createClock = `CREATE TABLE IF NOT EXISTS google_calendar_snapshot (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
)`;

/** @param {D1Database} db */
export async function readGoogleCalendarSnapshot(db) {
  // Tie each complete task snapshot to its original database and read order,
  // including when multiple browser windows or app processes request one.
  const [, , , clock, schedules] = await db.batch([
    db.prepare(createClock),
    db.prepare("INSERT OR IGNORE INTO google_calendar_snapshot (singleton, source_id) VALUES (1, ?)").bind(crypto.randomUUID()),
    db.prepare("UPDATE google_calendar_snapshot SET revision = revision + 1 WHERE singleton = 1"),
    db.prepare("SELECT source_id AS sourceId, revision FROM google_calendar_snapshot WHERE singleton = 1"),
    db.prepare(`SELECT id, title, scheduled_for AS scheduledFor, scheduled_time AS scheduledTime, duration_minutes AS durationMinutes
      FROM tasks WHERE scheduled_for IS NOT NULL ORDER BY id`),
  ]);
  const current = clock.results[0];
  if (!clock.success || !schedules.success || !current?.sourceId || !Number.isSafeInteger(current.revision) || !Array.isArray(schedules.results)) {
    throw new Error("The saved task schedules could not be read.");
  }
  const tasks = schedules.results.map(({ id, title, ...schedule }) => {
    try { return { id, title, ...readTaskSchedule(schedule) }; }
    catch {
      // An incomplete snapshot could remove an existing event from Google.
      throw Object.assign(new Error(`Fix the saved schedule for “${title}” before updating Google Calendar.`), { status: 409 });
    }
  });
  return {
    sourceId: current.sourceId,
    revision: current.revision,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    tasks,
  };
}
