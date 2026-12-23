import type { BoardUndo } from "../lib/board-undo.mjs";
import { boardUndoExpired } from "../lib/board-undo.mjs";

import type { getD1 } from "./index";

type DB = ReturnType<typeof getD1>;
type ScheduleTiming = { time: string | null; duration: number | null; anchor: string | null; occurrence?: string | null };
export type WorkflowRow = { id: number; status: string; archived: number; completed_at: string | null; manual_order: number | null; notify_at: string | null; notify_fired: number };
export type BoardUndoChange =
  | { kind: "jira" }
  | { kind: "reminder"; id: number; date: string; fired: number }
  | { kind: "status"; before: WorkflowRow; status: string; completedAt: string | null }
  | { kind: "area"; id: number; previous: string | null; next: string | null }
  | { kind: "schedule"; id: number; previous: string | null; next: string | null; previousTiming?: ScheduleTiming; nextTiming?: ScheduleTiming; projected?: boolean }
  | { kind: "order"; id: number; previous: number | null; next: number };

export const boardUndoSchema = `CREATE TABLE IF NOT EXISTS board_undo (
  part INTEGER PRIMARY KEY, undo_id TEXT NOT NULL, expires_at INTEGER NOT NULL, changes TEXT NOT NULL
)`;

export function localStatusUndo(row: WorkflowRow, status: string, doneAt: string): BoardUndoChange[] {
  if (row.status === status && Boolean(row.archived) === (status === "done")) return [];
  const { id, status: previous, archived, completed_at, manual_order, notify_at, notify_fired } = row;
  return [{ kind: "status", before: { id, status: previous, archived, completed_at, manual_order, notify_at, notify_fired }, status, completedAt: status === "done" ? completed_at || doneAt : null }];
}

export function jiraReminderUndo(row: WorkflowRow): BoardUndoChange[] {
  return !row.archived && row.notify_at ? [{ kind: "reminder", id: row.id, date: row.notify_at, fired: row.notify_fired }] : [];
}

export function recordBoardUndo(db: DB, undo: BoardUndo | undefined, changes: BoardUndoChange[]) {
  if (!undo || !changes.length || undo.expiresAt <= Date.now()) return [];
  return [
    db.prepare("DELETE FROM board_undo WHERE expires_at <= ?").bind(Date.now()),
    db.prepare("INSERT INTO board_undo (undo_id, expires_at, changes) VALUES (?, ?, ?)").bind(undo.id, undo.expiresAt, JSON.stringify(changes)),
  ];
}

function restoreStatement(db: DB, change: Exclude<BoardUndoChange, { kind: "jira" }>) {
  switch (change.kind) {
    case "status": {
      const { before, status, completedAt } = change;
      // Preserve unrelated field edits and only restore a reminder if completion cleared it.
      return db.prepare(`UPDATE tasks SET status = ?, archived = ?, completed_at = ?, manual_order = COALESCE(manual_order, ?),
        notify_at = CASE WHEN ? = 'done' AND notify_at IS NULL THEN ? ELSE notify_at END,
        notify_fired = CASE WHEN ? = 'done' AND notify_at IS NULL THEN ? ELSE notify_fired END, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND source = 'manual' AND status = ? AND archived = ? AND completed_at IS ? AND (? = 0 OR notify_at IS NULL)`)
        .bind(before.status, before.archived, before.completed_at, before.manual_order, status, before.notify_at, status, before.notify_fired,
          before.id, status, status === "done" ? 1 : 0, completedAt, before.archived);
    }
    case "reminder":
      return db.prepare("UPDATE tasks SET notify_at = ?, notify_fired = ? WHERE id = ? AND archived = 0 AND notify_at IS NULL")
        .bind(change.date, change.fired, change.id);
    case "area":
      return db.prepare(`UPDATE personal_task_areas SET area_id = ? WHERE task_id = ? AND area_id IS ?
        AND (? IS NULL OR EXISTS (SELECT 1 FROM personal_areas WHERE id = ?))`).bind(change.previous, change.id, change.next, change.previous, change.previous);
    case "schedule":
      if (change.previousTiming && change.nextTiming) return db.prepare(`UPDATE tasks
        SET scheduled_for = ?, scheduled_time = ?, duration_minutes = ?, recurrence_anchor = ?,
          recurrence_current = CASE WHEN ? THEN ? ELSE recurrence_current END
        WHERE id = ? AND archived = 0 AND recurrence_anchor IS ? AND (? OR recurrence_current IS ?)
        AND ((scheduled_for IS ? AND scheduled_time IS ? AND duration_minutes IS ?)
          OR (? = 1 AND scheduled_for IS ? AND scheduled_time IS ? AND duration_minutes IS ?))`)
        .bind(change.previous, change.previousTiming.time, change.previousTiming.duration, change.previousTiming.anchor,
          Number(change.previousTiming.occurrence !== undefined), change.previousTiming.occurrence ?? null,
          change.id, change.nextTiming.anchor, Number(change.nextTiming.occurrence === undefined), change.nextTiming.occurrence ?? null,
          change.next, change.nextTiming.time, change.nextTiming.duration,
          change.projected ? 1 : 0, change.previous, change.previousTiming.time, change.previousTiming.duration);
      return db.prepare("UPDATE tasks SET scheduled_for = ? WHERE id = ? AND archived = 0 AND scheduled_for IS ?")
        .bind(change.previous, change.id, change.next);
    case "order":
      return db.prepare("UPDATE tasks SET manual_order = ? WHERE id = ? AND manual_order IS ?")
        .bind(change.previous, change.id, change.next);
  }
}

export async function undoBoardAction(db: DB, undo: BoardUndo, cancelJira: () => Promise<void>) {
  const stored = await db.prepare("SELECT changes FROM board_undo WHERE undo_id = ? AND expires_at = ? ORDER BY part DESC")
    .bind(undo.id, undo.expiresAt).all<{ changes: string }>();
  if (!stored.results.length || undo.expiresAt <= Date.now()) throw boardUndoExpired();
  // A drag can move the workflow and then save manual order. Reverse those steps.
  const changes = stored.results.flatMap((row) => JSON.parse(row.changes) as BoardUndoChange[]);
  if (changes.some((change) => change.kind === "jira")) await cancelJira();
  const statements = changes.flatMap((change) => change.kind === "jira" ? [] : [restoreStatement(db, change)]);
  const result = await db.batch([...statements, db.prepare("DELETE FROM board_undo WHERE undo_id = ? AND expires_at = ?").bind(undo.id, undo.expiresAt)]);
  return result.slice(0, statements.length).some((entry) => !entry.meta.changes);
}
