import { validDescriptionFormat, descriptionFormatUpdate } from "../../../../lib/description-format.mjs";
import { cleanNotifyAt, cleanPriority, cleanText, ensureTaskSchema, isWorkflowStatus, parseTaskId } from "../../../../db/tasks";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";
import { fireReminderStatement, reminderEdit } from "../../../../lib/task-reminders";
import { firstRecurrenceDay, readTaskRecurrence, validCalendarDay } from "../../../../lib/task-recurrence.mjs";
import { readTaskSchedule, scheduleKeys } from "../../../../lib/task-schedule.mjs";
import { BOARD_UNDO_MS, readBoardUndo } from "../../../../lib/board-undo.mjs";
import { isTodaySection } from "../../../../lib/board-tasks";
import { readCompletionPercent } from "../../../../lib/task-progress";
import { readRecurrenceScope, removeTaskOccurrence, type TaskDeletionRow } from "../../../../db/task-occurrences";
import { jiraReminderUndo, localStatusUndo, recordBoardUndo, type BoardUndoChange, type WorkflowRow } from "../../../../db/board-undo";

type Row = WorkflowRow & {
  source: string; jira_key: string; title: string; priority: number; notes: string; jira_due_date: string | null;
  scheduled_for: string | null; scheduled_time: string | null; duration_minutes: number | null;
  recurrence: string | null; recurrence_anchor: string | null; recurrence_current: string | null; recurrence_job: string | null;
};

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
    const previousSchedule = { scheduledFor: current.scheduled_for, scheduledTime: current.scheduled_time, durationMinutes: current.duration_minutes };
    const schedule = readTaskSchedule(payload, previousSchedule);
    const scheduling = scheduleKeys.some((key) => Object.hasOwn(payload, key));
    const scheduleChanged = scheduleKeys.some((key) => schedule[key as keyof typeof schedule] !== previousSchedule[key as keyof typeof previousSchedule]);
    const jiraSchedule = current.source === "jira" && scheduleChanged ? { schedule, previousSchedule } : undefined;
    const previousRule = current.recurrence;
    const previousOccurrence = current.recurrence_current;
    const changingRule = Object.hasOwn(payload, "recurrence");
    const recurrence = changingRule ? readTaskRecurrence(payload.recurrence) : current.recurrence ? readTaskRecurrence(JSON.parse(current.recurrence)) : null;
    const dueDate = payload.fields?.duedate === undefined ? current.jira_due_date : payload.fields.duedate;
    const previousDate = current.scheduled_for || current.jira_due_date;
    const nextDate = schedule.scheduledFor || (typeof dueDate === "string" && validCalendarDay(dueDate) ? dueDate : null);
    const dateChanged = previousDate !== nextDate;
    const moved = Boolean(nextDate && dateChanged);
    const existingOccurrence = current.recurrence_current || previousDate || current.recurrence_anchor;
    const recurrenceCurrent = recurrence ? (moved ? nextDate : existingOccurrence || nextDate || firstRecurrenceDay(recurrence)) : null;
    const recurrenceAnchor = recurrence ? (moved || !current.recurrence_anchor ? recurrenceCurrent : current.recurrence_anchor) : null;
    if ((scheduleChanged || changingRule) && current.archived) return Response.json({ error: "Reopen the completed task before changing its schedule." }, { status: 409 });
    if ((scheduleChanged || changingRule || dateChanged) && current.recurrence_job) {
      return Response.json({ error: "The next occurrence is being created. Refresh the board before changing the schedule." }, { status: 409 });
    }
    const savedTiming = jiraSchedule ? schedule : previousSchedule;
    const savedRule = recurrence ? JSON.stringify(recurrence) : null;
    const localSchedule = (mayComplete = false) => d1.prepare(`UPDATE tasks SET
      scheduled_for = ?, scheduled_time = ?, duration_minutes = ?, recurrence = ?, recurrence_anchor = ?, recurrence_current = ?,
      recurrence_excluded_dates = CASE WHEN recurrence IS NOT NULL AND ? IS NOT NULL THEN recurrence_excluded_dates END,
      recurrence_end = CASE WHEN recurrence IS NOT NULL AND ? IS NOT NULL THEN recurrence_end END,
      recurrence_ready_at = CASE WHEN ? IS NULL THEN NULL WHEN archived = 1 THEN COALESCE(recurrence_ready_at, ?) ELSE NULL END
      WHERE id = ? AND (archived = 0 OR ? = 1)
      AND scheduled_for IS ? AND scheduled_time IS ? AND duration_minutes IS ? AND recurrence IS ? AND recurrence_current IS ? AND recurrence_job IS NULL`)
      .bind(schedule.scheduledFor, schedule.scheduledTime, schedule.durationMinutes, savedRule, recurrenceAnchor, recurrenceCurrent, savedRule, savedRule, savedRule,
        undo?.expiresAt ?? Date.now() + BOARD_UNDO_MS, id, Number(mayComplete),
        savedTiming.scheduledFor, savedTiming.scheduledTime, savedTiming.durationMinutes, previousRule, previousOccurrence);
    if (scheduling && Object.keys(payload).every((key) => key === "undo" || scheduleKeys.includes(key))) {
      if (!scheduleChanged) return Response.json({ ok: true });
      const remote = jiraSchedule && await requestJiraHelper("schedule", "POST", { key: current.jira_key, ...jiraSchedule, undo });
      if (remote) await cacheJiraResult(remote, { complete: false });
      const receipt = recordBoardUndo(d1, remote && !remote.undo ? undefined : undo, [
        ...(remote?.undo ? [{ kind: "jira" as const }] : []),
        { kind: "schedule", id, previous: current.scheduled_for, next: schedule.scheduledFor, projected: Boolean(remote),
          previousTiming: { time: current.scheduled_time, duration: current.duration_minutes, anchor: current.recurrence_anchor, occurrence: current.recurrence_current },
          nextTiming: { time: schedule.scheduledTime, duration: schedule.durationMinutes, anchor: recurrenceAnchor, occurrence: recurrenceCurrent },
        },
      ]);
      const [result] = await d1.batch([localSchedule(), ...receipt]);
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
      if ((payload.fields && Object.keys(payload.fields).length) || payload.targetStatusId || payload.targetColumnId || action || jiraSchedule) {
        const result = await requestJiraHelper("update", "POST", { key: current.jira_key, fields: payload.fields, baseFields: payload.baseFields, targetStatusId: payload.targetStatusId, targetColumnId: payload.targetColumnId, transitionFields: payload.transitionFields, expectedUpdatedAt: payload.expectedUpdatedAt, action, undo, ...jiraSchedule });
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
    if (scheduleChanged || changingRule || (recurrence && dateChanged)) {
      const mayComplete = payload.status === "done" || payload.action === "done" || Boolean(payload.targetStatusId || payload.targetColumnId);
      const result = await localSchedule(mayComplete).run();
      if (!result.meta.changes) return Response.json({ error: "The task changed. Refresh the board and try again." }, { status: 409 });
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
    const current = await d1.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<TaskDeletionRow>();
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    const payload = request.body && await request.json() || {};
    const saved = await removeTaskOccurrence(d1, current, {
      scope: readRecurrenceScope(payload.recurrenceScope),
      confirmDelete: payload.confirmDelete === true,
      expectedOccurrence: payload.expectedOccurrence,
      selectedOccurrence: payload.selectedOccurrence,
    });
    return Response.json({ ok: true, ...saved });
  } catch (error) { return errorResponse(error, "Unable to delete task."); }
}
