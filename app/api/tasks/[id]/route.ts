import { validDescriptionFormat, descriptionFormatUpdate } from "../../../../lib/description-format.mjs";
import { cleanNotifyAt, cleanPriority, cleanText, ensureTaskSchema, isWorkflowStatus, parseTaskId } from "../../../../db/tasks";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";
import { fireReminderStatement, reminderEdit } from "../../../../lib/task-reminders";
import { normalizedDate } from "../../../../lib/jira-fields.mjs";
import { readBoardUndo } from "../../../../lib/board-undo.mjs";
import { isTodaySection } from "../../../../lib/board-tasks";
import { readCompletionPercent } from "../../../../lib/task-progress";
import { jiraReminderUndo, localStatusUndo, recordBoardUndo, type BoardUndoChange, type WorkflowRow } from "../../../../db/board-undo";

type Row = WorkflowRow & { source: string; jira_key: string; title: string; priority: number; notes: string; scheduled_for: string | null };

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertLocalMutation(request);
    const id = parseTaskId((await context.params).id);
    if (!id) return Response.json({ error: "Invalid task id." }, { status: 400 });
    const d1 = await ensureTaskSchema();
    let current = await d1.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<Row>();
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    const payload = await request.json();
    if (payload.descriptionFormat !== undefined) validDescriptionFormat(payload.descriptionFormat);
    if (payload.notifyFired !== undefined) {
      if (payload.notifyFired !== true || typeof payload.expectedNotifyAt !== "string" || !cleanNotifyAt(payload.expectedNotifyAt) || Object.keys(payload).some((key) => !["notifyFired", "expectedNotifyAt"].includes(key))) return Response.json({ error: "Change or clear the reminder to reset it." }, { status: 400 });
      const statement = fireReminderStatement(id, payload.expectedNotifyAt);
      const result = await d1.prepare(statement.sql).bind(...statement.params).run();
      return Response.json({ ok: true, fired: Boolean(result.meta.changes) });
    }
    const undo = readBoardUndo(payload.undo);
    if (payload.scheduledFor !== undefined) {
      const day = payload.scheduledFor;
      if (Object.keys(payload).some((key) => !["scheduledFor", "undo"].includes(key)) ||
        (day !== null && (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || normalizedDate(day)?.slice(0, 10) !== day))) {
        return Response.json({ error: "Choose a valid day for this task." }, { status: 400 });
      }
      if (current.archived) return Response.json({ error: "Reopen the completed task before planning it." }, { status: 409 });
      if (day === current.scheduled_for) return Response.json({ ok: true });
      const update = d1.prepare("UPDATE tasks SET scheduled_for = ? WHERE id = ? AND archived = 0 AND scheduled_for IS ?")
        .bind(day, id, current.scheduled_for);
      const receipt = recordBoardUndo(d1, undo, [{ kind: "schedule", id, previous: current.scheduled_for, next: day }]);
      const [result] = await d1.batch([update, ...receipt]);
      if (!result.meta.changes) return Response.json({ error: "The task changed. Refresh the board and try again." }, { status: 409 });
      return Response.json({ ok: true, undo: receipt.length ? undo : undefined });
    }
    const completionPercent = readCompletionPercent(payload.completionPercent);
    if (payload.todaySection !== undefined) {
      if (Object.keys(payload).length !== 1 || !isTodaySection(payload.todaySection)) {
        return Response.json({ error: "Choose a Today section." }, { status: 400 });
      }
      const result = await d1.prepare("UPDATE tasks SET today_section = ? WHERE id = ? AND archived = 0")
        .bind(payload.todaySection, id).run();
      if (!result.meta.changes) return Response.json({ error: "Only unfinished tasks can move between Today sections." }, { status: 409 });
      return Response.json({ ok: true });
    }
    let recorded = false;
    const undoChanges: BoardUndoChange[] = [];
    let warning = "";
    if (current.source === "jira") {
      const action = payload.action || (payload.status === "done" ? "done" : payload.status === "now" ? "restore" : undefined);
      if (payload.title !== undefined || payload.priority !== undefined || (payload.status !== undefined && !["done", "now"].includes(payload.status))) return Response.json({ error: "Use Jira fields and workflow transitions to edit this task." }, { status: 400 });
      if ((payload.fields && Object.keys(payload.fields).length) || payload.targetStatusId || payload.targetColumnId || action) {
        const result = await requestJiraHelper("update", "POST", { key: current.jira_key, fields: payload.fields, baseFields: payload.baseFields, targetStatusId: payload.targetStatusId, targetColumnId: payload.targetColumnId, transitionFields: payload.transitionFields, expectedUpdatedAt: payload.expectedUpdatedAt, action, undo });
        const before = current;
        await cacheJiraResult(result, { complete: false });
        warning = typeof result.warning === "string" ? result.warning : "";
        current = await d1.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<Row>() || current;
        if (result.undo) undoChanges.push({ kind: "jira" }, ...(current.archived ? jiraReminderUndo(before) : []));
      }
      const reminder = reminderEdit(payload.notifyAt === undefined ? undefined : cleanNotifyAt(payload.notifyAt));
      const receipt = recordBoardUndo(d1, undo, undoChanges);
      const update = d1.prepare(`UPDATE tasks SET notes = COALESCE(?, notes), completion_percent = COALESCE(?, completion_percent)${reminder.sql ? `, ${reminder.sql}` : ""}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(payload.notes === undefined ? null : cleanText(payload.notes, 8000), completionPercent, ...reminder.params, id);
      await d1.batch([update, ...receipt]);
      recorded = receipt.length > 0;
    } else {
      const title = payload.title === undefined ? current.title : cleanText(payload.title, 300);
      if (!title) return Response.json({ error: "Title is required." }, { status: 400 });
      const status = isWorkflowStatus(payload.status) ? payload.status : current.status;
      const done = status === "done";
      const doneAt = new Date().toISOString();
      const reminder = reminderEdit(done ? null : payload.notifyAt === undefined ? undefined : cleanNotifyAt(payload.notifyAt), done);
      const receipt = recordBoardUndo(d1, undo, localStatusUndo(current, status, doneAt));
      const update = d1.prepare(`UPDATE tasks SET title = ?, priority = ?, status = ?, notes = ?, completion_percent = COALESCE(?, completion_percent)${reminder.sql ? `, ${reminder.sql}` : ""}, archived = ?,
        completed_at = ?, manual_order = CASE WHEN status = ? THEN manual_order ELSE NULL END, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(
        title, payload.priority === undefined ? current.priority : cleanPriority(payload.priority), status,
        payload.notes === undefined ? current.notes : cleanText(payload.notes, 8000), completionPercent, ...reminder.params, done ? 1 : 0,
        done ? current.completed_at || doneAt : null, status, id,
      );
      await d1.batch([update, ...receipt]);
      recorded = receipt.length > 0;
    }
    if (payload.descriptionFormat !== undefined) {
      const change = descriptionFormatUpdate(id,payload.descriptionFormat);
      await d1.prepare(change.sql).bind(...change.params).run();
    }
    return Response.json({ ok: true, warning, undo: recorded ? undo : undefined });
  } catch (error) { return errorResponse(error, "Unable to save task."); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertLocalMutation(request);
    const id = parseTaskId((await context.params).id);
    if (!id) return Response.json({ error: "Invalid task id." }, { status: 400 });
    const d1 = await ensureTaskSchema();
    const current = await d1.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<Row>();
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    if (current.source === "jira") {
      const payload = await request.json();
      const result = await requestJiraHelper("delete", "POST", { key: current.jira_key, confirmDelete: payload.confirmDelete === true });
      await cacheJiraResult(result, { complete: false });
      return Response.json({ ok: true, pending: Boolean(result.pending) });
    }
    await d1.batch([d1.prepare("DELETE FROM task_updates WHERE task_id = ?").bind(id), d1.prepare("DELETE FROM tasks WHERE id = ?").bind(id)]);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error, "Unable to delete task."); }
}
