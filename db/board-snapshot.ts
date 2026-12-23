import { ensureTaskSchema } from "./tasks";
import { areaTaskRows, listAreas } from "./areas";
import { listTags } from "./tags";
import { readRecurrenceExcludedDates, readTaskRecurrence } from "../lib/task-recurrence.mjs";
import { resolvedTaskAreas, type AreaSyncInfo } from "../lib/task-areas";
import { tagOrderClause, type TaskTag } from "../lib/task-tags";
import type { TodaySection } from "../lib/board-tasks";

type DB = Awaited<ReturnType<typeof ensureTaskSchema>>;

type TaskRow = {
  description_format: "todo" | "text" | null; id: number; jira_key: string; jira_url: string; title: string; priority: number; status: string; source: string;
  jira_status: string | null; jira_priority: string | null; jira_assignee: string | null;
  notes: string; notify_at: string | null; notify_fired: number; manual_order: number | null;
  jira_status_id: string | null; jira_description: string | null; jira_priority_id: string | null; jira_assignee_id: string | null;
  jira_project_id: string | null; jira_project_key: string | null; jira_issue_type_id: string | null; jira_issue_type: string | null;
  jira_parent_key: string | null; jira_due_date: string | null; jira_labels: string | null; jira_created_at: string | null; jira_updated_at: string | null;
  jira_sync_status: string | null; jira_sync_error: string | null; jira_is_subtask: number;
  jira_comments: string | null; scheduled_for: string | null;
  scheduled_time: string | null; duration_minutes: number | null; recurrence: string | null; recurrence_anchor: string | null; recurrence_current: string | null; recurrence_excluded_dates: string | null; recurrence_end: string | null; recurrence_ready_at: number | null;
  today_section: TodaySection | null; completion_percent: number | null;
  archived: number; completed_at: string | null; created_at: string; updated_at: string;
};

function groupByTask<Row extends { task_id: number }>(rows: Row[]) {
  const groups = new Map<number, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.task_id);
    if (group) group.push(row);
    else groups.set(row.task_id, [row]);
  }
  return groups;
}

export async function listBoardTasks(d1: DB, view: string | null) {
  const archived = view === "all" ? null : view === "done" ? 1 : 0;
  const scope = "WHERE (tasks.source = 'manual' OR tasks.jira_query_active = 1)"
    + (archived === null ? "" : " AND tasks.archived = ?");
  const query = (sql: string) => archived === null ? d1.prepare(sql) : d1.prepare(sql).bind(archived);
  const [tasks, updates, tags, areaRows] = await Promise.all([
    query(`SELECT tasks.* FROM tasks ${scope}
      ORDER BY archived, manual_order IS NULL, manual_order, priority, id DESC`).all<TaskRow>(),
    query(`SELECT task_updates.* FROM task_updates JOIN tasks ON tasks.id = task_updates.task_id
      ${scope} ORDER BY task_updates.created_at DESC, task_updates.id DESC`).all<{ id: number; task_id: number; body: string; created_at: string }>(),
    query(`SELECT tags.id, tags.name, tags.shortcut, assigned.task_id FROM personal_tags AS tags
      JOIN personal_task_tags AS assigned ON assigned.tag_id = tags.id JOIN tasks ON tasks.id = assigned.task_id
      ${scope} ORDER BY ${tagOrderClause("tags")}`).all<TaskTag & { task_id: number }>(),
    areaTaskRows(d1),
  ]);
  const areas = resolvedTaskAreas(areaRows);
  const tagsByTask = groupByTask(tags.results);
  const updatesByTask = groupByTask(updates.results);
  return tasks.results.map((row) => ({
    id: row.id, jiraKey: row.jira_key, jiraUrl: row.jira_url, title: row.title, priority: row.priority,
    status: row.status, source: row.source, state: row.jira_status, jiraPriority: row.jira_priority,
    jiraAssignee: row.jira_assignee, notes: row.notes, notifyAt: row.notify_at, notifyFired: Boolean(row.notify_fired),
    jiraStatusId: row.jira_status_id, description: row.jira_description || "", descriptionFormat: row.description_format, jiraPriorityId: row.jira_priority_id,
    jiraAssigneeId: row.jira_assignee_id, projectId: row.jira_project_id, projectKey: row.jira_project_key,
    issueTypeId: row.jira_issue_type_id, issueType: row.jira_issue_type, parentKey: row.jira_parent_key,
    dueDate: row.jira_due_date, scheduledFor: row.scheduled_for, scheduledTime: row.scheduled_time,
    durationMinutes: row.duration_minutes, recurrence: row.recurrence ? readTaskRecurrence(JSON.parse(row.recurrence)) : null, recurrenceAnchor: row.recurrence_anchor, recurrenceCurrent: row.recurrence_current, recurrenceReadyAt: row.recurrence_ready_at,
    recurrenceExcludedDates: readRecurrenceExcludedDates(row.recurrence_excluded_dates), recurrenceEnd: row.recurrence_end,
    labels: JSON.parse(row.jira_labels || "[]"), jiraUpdatedAt: row.jira_updated_at,
    todaySection: row.today_section, completionPercent: row.completion_percent ?? 0,
    syncStatus: row.jira_sync_status || "synced", syncError: row.jira_sync_error || "",
    isSubtask: Boolean(row.jira_is_subtask),
    areaId: areas.get(row.id) || null,
    tags: (tagsByTask.get(row.id) || []).map(({ id, name, shortcut }) => ({ id, name, shortcut })),
    comments: JSON.parse(row.jira_comments || "[]"),
    manualOrder: row.manual_order, archived: Boolean(row.archived), completedAt: row.completed_at,
    createdAt: row.created_at, jiraCreatedAt: row.jira_created_at, updatedAt: row.updated_at,
    updates: (updatesByTask.get(row.id) || []).map((update) => ({ id: update.id, body: update.body, createdAt: update.created_at })),
  }));
}

export async function readBoardSnapshot(d1: DB, areaSync: AreaSyncInfo, view = "all") {
  const [tasks, areas, tags] = await Promise.all([listBoardTasks(d1, view), listAreas(d1), listTags(d1)]);
  return { tasks, areas, tags, areaSync };
}
