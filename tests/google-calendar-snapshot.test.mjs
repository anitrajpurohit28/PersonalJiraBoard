import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readGoogleCalendarSnapshot } from "../lib/google-calendar-snapshot.mjs";
import { openNodeD1 } from "../local/node-d1.mjs";

const schema = `CREATE TABLE tasks (
  id INTEGER PRIMARY KEY, jira_key TEXT NOT NULL, title TEXT NOT NULL,
  scheduled_for TEXT, scheduled_time TEXT, duration_minutes INTEGER,
  archived INTEGER NOT NULL DEFAULT 0, jira_query_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT, notify_at TEXT
)`;

test("the Google snapshot contains only calendar fields and includes tasks hidden from the current board", async () => {
  const db = openNodeD1(":memory:");
  try {
    await db.batch([
      db.prepare(schema),
      db.prepare("INSERT INTO tasks VALUES (1,'local:one','Scheduled','2026-12-23','10:00',75,0,1,'private notes','reminder')"),
      db.prepare("INSERT INTO tasks VALUES (2,'KAN-2','Completed but scheduled','2026-12-24',NULL,NULL,1,0,NULL,NULL)"),
      db.prepare("INSERT INTO tasks VALUES (3,'KAN-3','A task without a schedule',NULL,NULL,NULL,0,1,NULL,NULL)"),
    ]);
    const initial = await readGoogleCalendarSnapshot(db);
    assert.deepEqual(initial.tasks, [
      { id: 1, title: "Scheduled", scheduledFor: "2026-12-23", scheduledTime: "10:00", durationMinutes: 75 },
      { id: 2, title: "Completed but scheduled", scheduledFor: "2026-12-24", scheduledTime: null, durationMinutes: null },
    ]);
    await db.batch([
      db.prepare("UPDATE tasks SET jira_key = 'KAN-1', scheduled_for = '2026-12-25', scheduled_time = NULL, duration_minutes = NULL, jira_query_active = 0 WHERE id = 1"),
      db.prepare("UPDATE tasks SET scheduled_for = NULL WHERE id = 2"),
    ]);
    const changed = await readGoogleCalendarSnapshot(db);
    assert.equal(changed.sourceId, initial.sourceId);
    assert.equal(changed.revision, initial.revision + 1);
    assert.deepEqual(changed.tasks, [{ id: 1, title: "Scheduled", scheduledFor: "2026-12-25", scheduledTime: null, durationMinutes: null }]);

    await db.prepare("DELETE FROM tasks WHERE id = 1").run();
    assert.deepEqual((await readGoogleCalendarSnapshot(db)).tasks, []);
  } finally { db.close(); }
});

test("separate readers share an ordered snapshot clock across restarts, and another database has a new identity", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pjb-google-snapshot-"));
  const original = join(folder, "tasks.sqlite"), replacement = join(folder, "replacement.sqlite");
  const first = openNodeD1(original);
  const second = openNodeD1(original);
  const fresh = openNodeD1(replacement);
  let reopened;
  try {
    await first.prepare(schema).run();
    const [one, two] = await Promise.all([readGoogleCalendarSnapshot(first), readGoogleCalendarSnapshot(second)]);
    assert.equal(one.sourceId, two.sourceId);
    assert.deepEqual([one.revision, two.revision], [1, 2]);
    reopened = openNodeD1(original);
    const next = await readGoogleCalendarSnapshot(reopened);
    assert.equal(next.sourceId, one.sourceId);
    assert.equal(next.revision, 3);
    await fresh.prepare(schema).run();
    assert.notEqual((await readGoogleCalendarSnapshot(fresh)).sourceId, one.sourceId);
  } finally {
    reopened?.close();
    first.close();
    second.close();
    fresh.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a malformed stored schedule fails the snapshot rather than removing that task's event", async () => {
  const db = openNodeD1(":memory:");
  try {
    await db.batch([
      db.prepare(schema),
      db.prepare("INSERT INTO tasks (id,jira_key,title,scheduled_for,scheduled_time) VALUES (1,'KAN-1','Invalid legacy task','mistyped','11:00')"),
    ]);
    await assert.rejects(readGoogleCalendarSnapshot(db), /Fix the saved schedule for “Invalid legacy task”/);
  } finally { db.close(); }
});
