import { firstRecurrenceDay, readTaskRecurrence, validCalendarDay } from "../../../lib/task-recurrence.mjs";
import { readTaskSchedule, type TaskSchedule } from "../../../lib/task-schedule.mjs";
import { validDescriptionFormat, descriptionFormatUpdate } from "../../../lib/description-format.mjs";
import { cleanNotifyAt, cleanText, ensureTaskSchema } from "../../../db/tasks";
import { requestJiraHelper } from "../../../lib/jira-helper";
import { reminderEdit } from "../../../lib/task-reminders";
import { cacheJiraResult } from "../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../lib/local-request";
import { parseTagIds, taskTagAssignment } from "../../../lib/task-tags";
import { initializeJiraTags } from "../../../lib/jira-tag-sync";
import { storedTags } from "../../../db/jira-tags";
import { listTags } from "../../../db/tags";
import { requireArea } from "../../../db/areas";
import { initialTaskAreaStatement } from "../../../lib/task-areas";
import { cachedAreaSync, initializeJiraAreas } from "../../../lib/jira-area-sync";
import { storedAreas } from "../../../db/jira-areas";
import { validLocalKey } from "../../../lib/jira-fields.mjs";
import { readCompletionPercent } from "../../../lib/task-progress";
import { listBoardTasks, readBoardSnapshot } from "../../../db/board-snapshot";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const view = params.get("view");
    if (params.get("catalogs") === "1") {
      // Area setup can change saved assignments, so finish it before reading tasks.
      const areaSync = await initializeJiraAreas().then((state) => state.sync).catch(() => cachedAreaSync());
      return Response.json(await readBoardSnapshot(await ensureTaskSchema(), areaSync, view || "all"));
    }
    return Response.json({ tasks: await listBoardTasks(await ensureTaskSchema(), view) });
  } catch (error) { return errorResponse(error, "Unable to load tasks."); }
}

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const payload = await request.json();
    const schedule = readTaskSchedule(payload);
    const recurrence = readTaskRecurrence(payload.recurrence ?? null);
    const dueDate = payload.fields?.duedate;
    const recurrenceAnchor = recurrence
      ? schedule.scheduledFor ?? (typeof dueDate === "string" && validCalendarDay(dueDate) ? dueDate : firstRecurrenceDay(recurrence))
      : null;
    const format = validDescriptionFormat(payload.descriptionFormat ?? "todo");
    if (payload.subtasks !== undefined && !Array.isArray(payload.subtasks)) throw Object.assign(new Error("Subtasks must be a list."), {status:400});
    const completionPercent = readCompletionPercent(payload.completionPercent);
    const children = ((payload.subtasks ?? []) as Array<{ requestId: string; fields: unknown; descriptionFormat?: unknown; completionPercent?: unknown } & Partial<TaskSchedule>>).map((child) => ({
      requestId: child.requestId,
      fields: child.fields,
      schedule: readTaskSchedule(child),
      format: validDescriptionFormat(child.descriptionFormat ?? "todo"),
      completionPercent: readCompletionPercent(child.completionPercent),
    }));
    const d1 = await ensureTaskSchema();
    const areaState = await initializeJiraAreas();
    if (areaState.result.areasMigrated && !areaState.sync.ready) return Response.json({ error: areaState.sync.message }, { status: 400 });
    const areaId = await requireArea(payload.areaId ?? null, d1);
    const selectedArea = areaId ? (await storedAreas(d1)).find((area) => area.id === areaId) : null;
    if (areaState.result.areasMigrated && selectedArea?.disabled) return Response.json({ error: "Choose an available Area from Jira." }, { status: 400 });
    const tagIds = parseTagIds(payload.tagIds || []);
    await initializeJiraTags();
    const knownTags = await listTags(d1);
    if (tagIds.some((id) => !knownTags.some((tag) => tag.id === id))) return Response.json({ error: "A selected tag no longer exists." }, { status: 400 });
    const selectedTags = (await storedTags(d1)).filter((tag) => tagIds.includes(tag.id));
    if (payload.tagIds !== undefined && payload.fields?.labels !== undefined && !Array.isArray(payload.fields.labels)) return Response.json({ error: "Labels must be a list." }, { status: 400 });
    const fields = { ...payload.fields, ...(payload.tagIds !== undefined ? { labels: [...new Set([...(payload.fields?.labels || []), ...selectedTags.map((tag) => tag.jira_label!)])] } : {}) };
    const result = await requestJiraHelper("create", "POST", {
      requestId: payload.requestId, projectId: payload.projectId, issueTypeId: payload.issueTypeId, fields,
      areaOptionId: selectedArea?.jira_option_id || null, parentKey: payload.parentKey,
      ...(payload.useJiraDefaults === true ? { useJiraDefaults: true } : {}),
      schedule,
      subtasks: payload.subtasks === undefined ? undefined : children.map(({ requestId, fields, schedule }) => ({
        requestId, fields, schedule,
      })),
    });
    let warning = typeof result.warning === "string" ? result.warning : "";
    let id: number | undefined;
    try {
      await cacheJiraResult(result, { complete: false, createdLocally: true });
      id = (await d1.prepare("SELECT id FROM tasks WHERE (jira_key = ? OR jira_key = (SELECT jira_key FROM jira_task_aliases WHERE local_key = ?)) AND source = 'jira'").bind(result.key, result.key).first<{ id: number }>())?.id;
      if (id) { const change = descriptionFormatUpdate(id,format); await d1.prepare(change.sql).bind(...change.params).run(); }
      for (const child of children) {
        const key = `local:${child.requestId}`;
        const row = await d1.prepare("SELECT id FROM tasks WHERE jira_key = ? OR jira_key = (SELECT jira_key FROM jira_task_aliases WHERE local_key = ?)").bind(key,key).first<{id:number}>();
        if (!row) continue;
        const change = descriptionFormatUpdate(row.id, child.format);
        await d1.batch([
          d1.prepare(change.sql).bind(...change.params),
          ...(child.completionPercent === null ? [] : [
            d1.prepare("UPDATE tasks SET completion_percent = COALESCE(completion_percent, ?) WHERE id = ?").bind(child.completionPercent, row.id),
          ]),
        ]);
      }
      const reminder = reminderEdit(payload.notifyAt === undefined ? undefined : cleanNotifyAt(payload.notifyAt));
      const assignments = [
        ...(payload.notes === undefined ? [] : ["notes = ?"]),
        ...(reminder.sql ? [reminder.sql] : []),
        // Repeated create requests must keep progress edited after the original creation.
        ...(completionPercent === null ? [] : ["completion_percent = COALESCE(completion_percent, ?)"]),
      ];
      if (id && recurrence) {
        // The helper owns scheduled timing. The recurrence rule stays on this device.
        const receipt = `task-schedule:${id}`;
        await d1.batch([
          d1.prepare(`UPDATE tasks SET recurrence = ?, recurrence_anchor = ?, recurrence_current = ? WHERE id = ? AND recurrence IS NULL
            AND NOT EXISTS (SELECT 1 FROM task_migrations WHERE name = ?)`)
            .bind(JSON.stringify(recurrence), recurrenceAnchor, recurrenceAnchor, id, receipt),
          d1.prepare("INSERT OR IGNORE INTO task_migrations (name) VALUES (?)").bind(receipt),
        ]);
      }
      if (id && assignments.length) await d1.prepare(`UPDATE tasks SET ${assignments.join(", ")} WHERE id = ?`)
        .bind(...(payload.notes === undefined ? [] : [cleanText(payload.notes, 8000)]), ...reminder.params, ...(completionPercent === null ? [] : [completionPercent]), id).run();
      if (!areaState.result.areasMigrated && id && !(result.issue as { fields?: { parent?: { key?: string } } } | undefined)?.fields?.parent?.key) {
        const assignment = initialTaskAreaStatement(id, areaId);
        await d1.prepare(assignment.sql).bind(...assignment.params).run();
      }
      if (id && tagIds.length) await d1.batch(tagIds.map((tagId) => { const change = taskTagAssignment(id!, tagId, true); return d1.prepare(change.sql).bind(...change.params); }));
    } catch {
      warning = `${warning} The task is saved in the sync queue, but its local details could not be cached. Refresh before submitting again.`.trim();
    }
    return Response.json({ ok: true, id, jiraKey: result.key, jiraUrl: validLocalKey(result.key) ? "" : `${result.baseUrl}/browse/${result.key}`, pending: Boolean(result.pending), warning }, { status: 201 });
  } catch (error) { return errorResponse(error, "Unable to create task."); }
}
