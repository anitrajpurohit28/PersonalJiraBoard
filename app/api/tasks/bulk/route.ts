import { ensureTaskSchema } from "../../../../db/tasks";
import { bulkTaskStatements, orderJiraDeletion, parseBulkTaskRequest } from "../../../../lib/bulk-tasks";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";
import { readBoardUndo } from "../../../../lib/board-undo.mjs";
import { readRecurrenceScope, removeTaskOccurrence, type TaskDeletionRow } from "../../../../db/task-occurrences";
import { jiraReminderUndo, localStatusUndo, recordBoardUndo, type WorkflowRow, type BoardUndoChange } from "../../../../db/board-undo";

type Row = WorkflowRow & TaskDeletionRow & { jira_parent_key: string | null };
type Success = { key: string; undo?: unknown };
type Failure = { key: string; error: string };

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const payload = await request.json();
    const selection = parseBulkTaskRequest(payload);
    const undo = selection.action === "done" ? readBoardUndo(payload.undo) : undefined;
    const d1 = await ensureTaskSchema();
    const rows = (await d1.prepare(`SELECT id, source, jira_key, jira_parent_key, status, archived, completed_at, manual_order, notify_at, notify_fired,
      recurrence, recurrence_anchor, recurrence_current, recurrence_excluded_dates, recurrence_end, recurrence_ready_at, recurrence_job, scheduled_for, scheduled_time, duration_minutes, jira_due_date
      FROM tasks WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(selection.ids)).all<Row>()).results || [];
    if (rows.length !== selection.ids.length) return Response.json({ error: "The selection changed. Refresh and select the tasks again." }, { status: 409 });
    const selectedJiraRows = rows.filter((row) => row.source === "jira");
    const jiraRows = selection.action === "delete" ? orderJiraDeletion(selectedJiraRows) : selectedJiraRows;
    if (selection.action === "delete" && jiraRows.length && payload.confirmDelete !== true) return Response.json({ error: "Confirm deleting these issues from Jira first." }, { status: 400 });
    if (selection.action === "delete" && (rows.some((row) => row.recurrence) || payload.recurrenceScope !== undefined)) {
      const scope = readRecurrenceScope(payload.recurrenceScope);
      if (!scope) return Response.json({ error: "Choose whether to delete the selected occurrences or end their series." }, { status: 400 });
      const succeededIds: number[] = [];
      const failed: Failure[] = [];
      let pending = false;
      for (const row of [...jiraRows, ...rows.filter((row) => row.source !== "jira")]) {
        try {
          const result = await removeTaskOccurrence(d1, row, {
            scope, confirmDelete: payload.confirmDelete === true, expectedOccurrence: payload.expectedOccurrences?.[row.id],
            selectedOccurrence: payload.selectedOccurrences?.[row.id],
          });
          succeededIds.push(row.id);
          pending ||= result.pending;
        } catch (error) { failed.push({ key: row.jira_key, error: error instanceof Error ? error.message : "Unable to delete this task." }); }
      }
      return Response.json({ ok: !failed.length, succeededIds, failed, pending });
    }
    const succeededKeys = new Set<string>();
    const undoKeys = new Set<string>();
    const failed: Failure[] = [];
    for (let index = 0; index < jiraRows.length; index += 20) {
      const keys = jiraRows.slice(index, index + 20).map((row) => row.jira_key);
      try {
        const result = await requestJiraHelper("bulk", "POST", { action: selection.action, keys, confirmDelete: payload.confirmDelete === true, undo });
        await cacheJiraResult(result, { complete: false });
        for (const success of result.succeeded as Success[]) {
          succeededKeys.add(success.key);
          if (success.undo) undoKeys.add(success.key);
        }
        failed.push(...result.failed as Failure[]);
      } catch (error) { for (const key of keys) if (!succeededKeys.has(key)) failed.push({ key, error: error instanceof Error ? error.message : "Unable to update Jira." }); }
    }
    const succeededIds = rows.filter((row) => row.source !== "jira" || succeededKeys.has(row.jira_key)).map((row) => row.id);
    const localIds = rows.filter((row) => row.source !== "jira").map((row) => row.id);
    const doneAt = new Date().toISOString();
    const changes: BoardUndoChange[] = undoKeys.size ? [{ kind: "jira" }, ...jiraRows.filter((row) => undoKeys.has(row.jira_key)).flatMap(jiraReminderUndo)] : [];
    if (undo) changes.push(...rows.filter((row) => row.source !== "jira").flatMap((row) => localStatusUndo(row, "done", doneAt)));
    const receipt = recordBoardUndo(d1, undo, changes);
    const statements = localIds.length ? bulkTaskStatements(selection.action, localIds, doneAt) : [];
    if (statements.length || receipt.length) await d1.batch([...statements.map(({ sql, params }) => d1.prepare(sql).bind(...params)), ...receipt]);
    return Response.json({ ok: !failed.length, succeededIds, failed, pending: jiraRows.length > 0, undo: receipt.length ? undo : undefined });
  } catch (error) { return errorResponse(error, "Unable to save the bulk action."); }
}
