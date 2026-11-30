import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { openNodeD1 } from "../local/node-d1.mjs";
import { boardUndoSchema, localStatusUndo, recordBoardUndo, undoBoardAction } from "../db/board-undo.ts";
import { BOARD_UNDO_MS } from "../lib/board-undo.mjs";
import { boardSyncStatus, needsSyncAttention } from "../lib/board-sync.ts";

test("Undo restores the previous local workflow, reminder, and order while keeping other edits", async () => {
  const db = openNodeD1(":memory:");
  try {
    await db.batch([
      db.prepare(boardUndoSchema),
      db.prepare(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, source TEXT, title TEXT, status TEXT, archived INTEGER,
        completed_at TEXT, manual_order INTEGER, notify_at TEXT, notify_fired INTEGER, updated_at TEXT)`),
      db.prepare("INSERT INTO tasks VALUES (1, 'manual', 'Task', 'waiting', 0, NULL, 5, '2026-11-30T09:00:00Z', 1, NULL)"),
    ]);
    const before = await db.prepare("SELECT * FROM tasks").first();
    const undo = { id: randomUUID(), expiresAt: Date.now() + BOARD_UNDO_MS };
    const completedAt = "2026-11-30T11:00:00Z";
    await db.batch([
      db.prepare("UPDATE tasks SET status = 'done', archived = 1, completed_at = ?, manual_order = NULL, notify_at = NULL, notify_fired = 0").bind(completedAt),
      ...recordBoardUndo(db, undo, localStatusUndo(before, "done", completedAt)),
    ]);
    await db.batch([
      db.prepare("UPDATE tasks SET manual_order = 0, title = 'New title'"),
      ...recordBoardUndo(db, undo, [{ kind: "order", id: 1, previous: null, next: 0 }]),
    ]);
    const keptNewer = await undoBoardAction(db, undo, async () => { assert.fail("A local task must not reach Jira"); });
    assert.equal(keptNewer, false);
    const restored = await db.prepare("SELECT * FROM tasks").first();
    assert.equal(restored.title, "New title");
    for (const key of ["status", "archived", "completed_at", "manual_order", "notify_at", "notify_fired"]) assert.equal(restored[key], before[key]);
    await assert.rejects(undoBoardAction(db, undo, async () => {}), /undo period has ended/i);
  } finally { db.close(); }
});

test("Undo clears a Today plan and keeps a newer plan when the task changed again", async () => {
  const db = openNodeD1(":memory:");
  try {
    await db.batch([
      db.prepare(boardUndoSchema),
      db.prepare("CREATE TABLE tasks (id INTEGER PRIMARY KEY, archived INTEGER, scheduled_for TEXT, jira_due_date TEXT)"),
      db.prepare("INSERT INTO tasks VALUES (1, 0, '2026-11-30', '2026-12-04'), (2, 0, '2026-12-01', NULL)"),
    ]);
    const undo = { id: randomUUID(), expiresAt: Date.now() + BOARD_UNDO_MS };
    await db.batch(recordBoardUndo(db, undo, [
      { kind: "schedule", id: 1, previous: null, next: "2026-11-30" },
      { kind: "schedule", id: 2, previous: null, next: "2026-11-30" },
    ]));
    const keptNewer = await undoBoardAction(db, undo, async () => { assert.fail("A Today plan is local"); });
    assert.equal(keptNewer, true);
    assert.deepEqual((await db.prepare("SELECT scheduled_for, jira_due_date FROM tasks ORDER BY id").all()).results.map((row) => ({ ...row })),
      [{ scheduled_for: null, jira_due_date: "2026-12-04" }, { scheduled_for: "2026-12-01", jira_due_date: null }]);
  } finally { db.close(); }
});

test("One sync indicator distinguishes pending local changes, successful copies, and errors", () => {
  const connected = { connected: true, phase: "connected", queue: { pending: 0, attention: 0, lastSyncedAt: "2026-11-30T10:00:00Z" } };
  assert.equal(boardSyncStatus(connected, false, "").label, "Synced to Jira");
  assert.equal(boardSyncStatus({ ...connected, queue: { ...connected.queue, pending: 1 } }, false, "").label, "Saved on this device");
  assert.equal(boardSyncStatus({ connected: false, phase: "offline", availableOffline: true }, false, "").label, "Saved on this device");
  assert.equal(boardSyncStatus(connected, false, "Cache failed").label, "Needs attention");
  assert.equal(boardSyncStatus({ ...connected, queue: { pending: 1, attention: 1 } }, true, "").label, "Needs attention");
  assert.deepEqual(["pending", "conflict", "sending", "uncertain"].map((status) => needsSyncAttention({ status })), [false, true, false, true]);
});
