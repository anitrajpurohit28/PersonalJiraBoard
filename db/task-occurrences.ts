import { cacheJiraResult } from "../lib/jira-result";
import { requestJiraHelper } from "../lib/jira-helper";
import { cleanText, ensureTaskSchema } from "./tasks";
import { localCalendarDay, nextUnexcludedRecurrenceDate, readRecurrenceExcludedDates, readTaskRecurrence, shiftCalendarDay, validCalendarDay } from "../lib/task-recurrence.mjs";
import type { TaskSchedule } from "../lib/task-schedule.mjs";

type DB = Awaited<ReturnType<typeof ensureTaskSchema>>;
type Occurrence = {
  id: number; jira_key: string; archived: number; source: "manual" | "jira"; title: string; notes: string; priority: number;
  jira_project_id: string | null; jira_issue_type_id: string | null; jira_priority_id: string | null;
  jira_parent_key: string | null; jira_labels: string | null; jira_description: string | null;
  jira_due_date: string | null; description_format: string | null; scheduled_for: string | null;
  scheduled_time: string | null; duration_minutes: number | null; area_id: string | null; jira_option_id: string | null;
  recurrence: string; recurrence_anchor: string | null; recurrence_current: string | null; recurrence_job: string | null;
  recurrence_excluded_dates: string | null; recurrence_end: string | null;
};
type OccurrenceTiming = Pick<Occurrence, "scheduled_for" | "scheduled_time" | "duration_minutes" | "jira_due_date" | "recurrence_anchor" | "recurrence_current" | "recurrence_excluded_dates" | "recurrence_end">;
export type TaskDeletionRow = OccurrenceTiming & Pick<Occurrence, "id" | "jira_key" | "archived" | "source" | "recurrence_job"> & {
  recurrence: string | null;
  recurrence_ready_at: number | null;
};
type RecurrenceScope = "occurrence" | "series";
type TaskDeleteOptions = { scope?: RecurrenceScope; confirmDelete: boolean; expectedOccurrence?: unknown; selectedOccurrence?: unknown };

type RepeatJob = {
  requestId: string; source: Occurrence["source"]; priority: number; notes: string; descriptionFormat: string | null;
  scheduledFor: string | null; scheduledTime: string | null; durationMinutes: number | null;
  recurrence: string; anchor: string; occurrenceDate?: string; areaId: string | null; tags: string[];
  exclusions?: string | null; end?: string | null;
  jira: { requestId: string; projectId?: string; issueTypeId?: string; parentKey?: string; areaOptionId: string | null; schedule?: TaskSchedule;
    fields: { summary: string; description?: string; duedate?: string; priority?: string; labels?: string[] } };
};

function occurrenceDate(task: Pick<Occurrence, "scheduled_for" | "jira_due_date" | "recurrence_current" | "recurrence_anchor">) {
  return task.scheduled_for || task.jira_due_date || task.recurrence_current || task.recurrence_anchor;
}

function recurrenceDetails(task: OccurrenceTiming & { recurrence: string }) {
  const current = occurrenceDate(task);
  const anchor = task.recurrence_anchor || current;
  const rule = readTaskRecurrence(JSON.parse(task.recurrence));
  if (!rule || !validCalendarDay(anchor) || !validCalendarDay(current) || !current || !anchor) {
    throw new Error("The recurring task needs a valid starting date.");
  }
  return { current, anchor, rule, exclusions: readRecurrenceExcludedDates(task.recurrence_excluded_dates), end: task.recurrence_end };
}

const unchangedRecurrence = `id = ? AND archived = ? AND recurrence IS ?
  AND recurrence_anchor IS ? AND recurrence_current IS ? AND recurrence_excluded_dates IS ? AND recurrence_end IS ?
  AND recurrence_job IS NULL`;

function recurrenceVersion(task: Omit<TaskDeletionRow, "recurrence_ready_at">) {
  return [task.id, task.archived, task.recurrence, task.recurrence_anchor, task.recurrence_current, task.recurrence_excluded_dates, task.recurrence_end];
}

async function prepareJob(d1: DB, task: Occurrence, current: string, anchor: string, next: string) {
  const offset = (Date.parse(next) - Date.parse(current)) / 86400000;
  const requestId = crypto.randomUUID();
  const tags = (await d1.prepare("SELECT tag_id FROM personal_task_tags WHERE task_id = ?").bind(task.id).all<{ tag_id: string }>()).results.map((tag) => tag.tag_id);
  const due = shiftCalendarDay(task.jira_due_date, offset);
  const description = task.jira_description?.replace(/^(\s*(?:[-*]\s+)?)\[[xX]\](?=\s)/gm, "$1[ ]");
  const schedule = { scheduledFor: task.scheduled_for ? next : null, scheduledTime: task.scheduled_time, durationMinutes: task.duration_minutes };
  return {
    requestId, source: task.source, notes: task.notes, priority: task.priority, descriptionFormat: task.description_format,
    ...schedule,
    recurrence: task.recurrence, anchor, occurrenceDate: next, areaId: task.area_id, tags, exclusions: task.recurrence_excluded_dates, end: task.recurrence_end,
    jira: { requestId, projectId: task.jira_project_id || undefined, issueTypeId: task.jira_issue_type_id || undefined,
      parentKey: task.jira_parent_key || undefined, areaOptionId: task.jira_option_id, ...(Object.values(schedule).some((field) => field !== null) ? { schedule } : {}),
      fields: { summary: task.title, ...(description ? { description } : {}), ...(due ? { duedate: due } : {}),
        ...(task.jira_priority_id ? { priority: task.jira_priority_id } : {}),
        ...(task.jira_labels ? { labels: JSON.parse(task.jira_labels) as string[] } : {}) },
    },
  };
}

async function createOccurrence(d1: DB, task: Occurrence) {
  if (!task.recurrence_job) {
    const { current, anchor, rule, exclusions, end } = recurrenceDetails(task);
    const today = localCalendarDay();
    const next = nextUnexcludedRecurrenceDate(rule, anchor, today > current ? today : current, exclusions, end);
    if (!next) return await endRecurrence(d1, task, current) ? "finished" : false;
    const prepared = await prepareJob(d1, task, current, anchor, next);
    await d1.prepare(`UPDATE tasks SET recurrence_job = ? WHERE ${unchangedRecurrence}`)
      .bind(JSON.stringify(prepared), ...recurrenceVersion(task)).run();
  }
  const stored = await d1.prepare("SELECT recurrence_job FROM tasks WHERE id = ? AND archived = 1 AND recurrence IS NOT NULL")
    .bind(task.id).first<{ recurrence_job: string | null }>();
  if (!stored?.recurrence_job) return false;
  // Reuse the same helper request ID AND payload after a timeout or restart.
  const serialized = stored.recurrence_job;
  const job = JSON.parse(serialized) as RepeatJob;
  let key = `local:${job.requestId}`;
  if (job.source === "jira") {
    const saved = await requestJiraHelper("create", "POST", job.jira);
    await cacheJiraResult(saved, { complete: false, createdLocally: true });
    key = String(saved.key);
  } else {
    await d1.prepare(`INSERT INTO tasks (jira_key, title, source, priority, notes, jira_description, jira_due_date)
      VALUES (?, ?, 'manual', ?, ?, ?, ?) ON CONFLICT(jira_key) DO NOTHING`)
      .bind(key, job.jira.fields.summary, job.priority, job.notes, job.jira.fields.description ?? null, job.jira.fields.duedate ?? null).run();
  }
  const next = await d1.prepare("SELECT id FROM tasks WHERE jira_key = ? OR jira_key = (SELECT jira_key FROM jira_task_aliases WHERE local_key = ?)")
    .bind(key, `local:${job.requestId}`).first<{ id: number }>();
  if (!next) throw new Error("The next occurrence is saved and needs a board refresh.");
  const currentJob = "EXISTS (SELECT 1 FROM tasks WHERE id = ? AND recurrence_job = ?)";
  const currentJobParams = [task.id, serialized];
  const results = await d1.batch([
    d1.prepare(`UPDATE tasks SET
      scheduled_for = CASE WHEN jira_schedule_known IS NULL THEN ? ELSE scheduled_for END,
      scheduled_time = CASE WHEN jira_schedule_known IS NULL THEN ? ELSE scheduled_time END,
      duration_minutes = CASE WHEN jira_schedule_known IS NULL THEN ? ELSE duration_minutes END,
      recurrence = ?, recurrence_anchor = ?, recurrence_current = ?, recurrence_excluded_dates = ?, recurrence_end = ?,
      notes = ?, description_format = ?, completion_percent = 0
      WHERE id = ? AND ${currentJob}`)
      .bind(job.scheduledFor, job.scheduledTime, job.durationMinutes, job.recurrence, job.anchor, job.occurrenceDate ?? job.scheduledFor ?? job.jira.fields.duedate ?? job.anchor,
        job.exclusions ?? null, job.end ?? null, job.notes, job.descriptionFormat, next.id, ...currentJobParams),
    d1.prepare(`INSERT OR IGNORE INTO personal_task_areas (task_id, area_id)
      SELECT ?, (SELECT id FROM personal_areas WHERE id = ?) WHERE ${currentJob}`).bind(next.id, job.areaId, ...currentJobParams),
    ...job.tags.map((tag) => d1.prepare(`INSERT OR IGNORE INTO personal_task_tags (task_id, tag_id)
      SELECT ?, id FROM personal_tags WHERE id = ? AND ${currentJob}`).bind(next.id, tag, ...currentJobParams)),
    d1.prepare(`UPDATE tasks SET recurrence = NULL, recurrence_anchor = NULL, recurrence_current = ?,
      recurrence_excluded_dates = NULL, recurrence_end = NULL, recurrence_ready_at = NULL, recurrence_job = NULL WHERE id = ? AND recurrence_job = ?`)
      .bind(occurrenceDate(task), task.id, serialized),
  ]);
  return results[0]?.meta.changes ? "created" : false;
}

const scopeRequired = () => Object.assign(new Error("Choose whether to delete this occurrence or the entire series."), { status: 400 });

export function readRecurrenceScope(scope: unknown): RecurrenceScope | undefined {
  if (scope === undefined || scope === "occurrence" || scope === "series") return scope;
  throw scopeRequired();
}

const recurrenceChanged = () => Object.assign(new Error("This recurring task changed. Refresh the board and try again."), { status: 409 });

async function removeStoredTask(d1: DB, task: TaskDeletionRow, confirmDelete: boolean) {
  if (task.source === "jira") {
    const result = await requestJiraHelper("delete", "POST", { key: task.jira_key, confirmDelete });
    await cacheJiraResult(result, { complete: false });
    return { pending: Boolean(result.pending) };
  }
  await d1.batch([
    d1.prepare("DELETE FROM task_updates WHERE task_id = ?").bind(task.id),
    d1.prepare("DELETE FROM tasks WHERE id = ?").bind(task.id),
  ]);
  return { pending: false };
}

async function skipActiveOccurrence(d1: DB, task: TaskDeletionRow & { recurrence: string }, anchor: string, next: string) {
  const previousSchedule = { scheduledFor: task.scheduled_for, scheduledTime: task.scheduled_time, durationMinutes: task.duration_minutes };
  const nextSchedule = { ...previousSchedule, scheduledFor: task.scheduled_for ? next : null };
  const moveDueDate = !task.scheduled_for && Boolean(task.jira_due_date);
  const nextDue = moveDueDate ? next : task.jira_due_date;
  let remote;
  if (task.source === "jira" && (task.scheduled_for || moveDueDate)) {
    remote = moveDueDate
      ? await requestJiraHelper("update", "POST", { key: task.jira_key, fields: { duedate: nextDue } })
      : await requestJiraHelper("schedule", "POST", { key: task.jira_key, schedule: nextSchedule, previousSchedule });
    await cacheJiraResult(remote, { complete: false });
  }
  const savedDate = remote ? nextSchedule.scheduledFor : task.scheduled_for;
  const savedDue = remote ? nextDue : task.jira_due_date;
  const write = await d1.prepare(`UPDATE tasks SET
    scheduled_for = ?, jira_due_date = ?, recurrence_anchor = ?, recurrence_current = ?, updated_at = CURRENT_TIMESTAMP
    WHERE ${unchangedRecurrence} AND scheduled_for IS ? AND jira_due_date IS ? AND scheduled_time IS ? AND duration_minutes IS ?`)
    .bind(nextSchedule.scheduledFor, nextDue, anchor, next, ...recurrenceVersion(task), savedDate, savedDue, task.scheduled_time, task.duration_minutes).run();
  if (!write.meta.changes) throw recurrenceChanged();
  return { pending: Boolean(remote?.pending), nextOccurrence: next };
}

async function endRecurrence(d1: DB, task: Omit<TaskDeletionRow, "recurrence_ready_at">, current: string) {
  return Boolean((await d1.prepare(`UPDATE tasks SET recurrence = NULL, recurrence_anchor = NULL, recurrence_current = ?,
    recurrence_excluded_dates = NULL, recurrence_end = NULL, recurrence_ready_at = NULL WHERE ${unchangedRecurrence}`)
    .bind(task.archived ? current : null, ...recurrenceVersion(task)).run()).meta.changes);
}

async function removeCurrentSeries(d1: DB, task: TaskDeletionRow, current: string, confirmDelete: boolean) {
  // Stop generation before the helper can queue a Jira delete. The worker only
  // claims completed rows whose repeat rule is still present.
  if (!await endRecurrence(d1, task, current)) throw recurrenceChanged();
  if (task.archived) return { pending: false };
  try {
    return await removeStoredTask(d1, task, confirmDelete);
  } catch (error) {
    const retryAt = task.recurrence_ready_at ?? Date.now() + 1000;
    await d1.prepare(`UPDATE tasks SET recurrence = ?, recurrence_anchor = ?, recurrence_current = ?,
      recurrence_excluded_dates = ?, recurrence_end = ?, recurrence_ready_at = CASE WHEN archived = 1 THEN ? ELSE NULL END
      WHERE id = ? AND recurrence IS NULL AND recurrence_job IS NULL`)
      .bind(task.recurrence, task.recurrence_anchor, task.recurrence_current, task.recurrence_excluded_dates, task.recurrence_end,
        retryAt, task.id).run();
    throw error;
  }
}

export async function removeTaskOccurrence(d1: DB, task: TaskDeletionRow, { scope, confirmDelete, expectedOccurrence, selectedOccurrence }: TaskDeleteOptions) {
  if (expectedOccurrence !== undefined && (!task.recurrence || expectedOccurrence !== occurrenceDate(task))) throw recurrenceChanged();
  if (!task.recurrence) {
    if (selectedOccurrence !== undefined) throw recurrenceChanged();
    return removeStoredTask(d1, task, confirmDelete);
  }
  if (!scope) throw scopeRequired();
  if (task.source === "jira" && !confirmDelete) {
    throw Object.assign(new Error("Confirm deleting this task first."), { status: 400 });
  }
  if (task.recurrence_job) throw recurrenceChanged();
  const recurringTask = { ...task, recurrence: task.recurrence };
  const { current, anchor, rule, exclusions, end } = recurrenceDetails(recurringTask);
  const selected = selectedOccurrence === undefined ? current : selectedOccurrence;
  if (typeof selected !== "string" || !validCalendarDay(selected)) {
    throw Object.assign(new Error("Choose a valid occurrence date."), { status: 400 });
  }
  if (selected !== current) {
    const preceding = shiftCalendarDay(selected, -1);
    if (selected < current || task.archived || !preceding || nextUnexcludedRecurrenceDate(rule, anchor, preceding, [], end) !== selected) {
      throw recurrenceChanged();
    }
  }

  if (scope === "series") {
    const today = localCalendarDay();
    const cutoff = selected > today ? selected : today;
    if (cutoff <= current) return removeCurrentSeries(d1, task, current, confirmDelete);
    if (!end || cutoff < end) {
      const updated = await d1.prepare(`UPDATE tasks SET recurrence_end = ? WHERE ${unchangedRecurrence}`)
        .bind(cutoff, ...recurrenceVersion(task)).run();
      if (!updated.meta.changes) throw recurrenceChanged();
    }
    return { pending: false };
  }

  if (selected !== current) {
    if (!exclusions.includes(selected)) {
      const updated = await d1.prepare(`UPDATE tasks SET recurrence_excluded_dates = ? WHERE ${unchangedRecurrence}`)
        .bind(JSON.stringify([...exclusions, selected].sort()), ...recurrenceVersion(task)).run();
      if (!updated.meta.changes) throw recurrenceChanged();
    }
    return { pending: false };
  }
  if (!task.archived) {
    const next = nextUnexcludedRecurrenceDate(rule, anchor, current, exclusions, end);
    return next ? skipActiveOccurrence(d1, recurringTask, anchor, next) : removeCurrentSeries(d1, task, current, confirmDelete);
  }
  const archived = await d1.prepare(`SELECT tasks.*, assignment.area_id, area.jira_option_id FROM tasks
    LEFT JOIN personal_task_areas AS assignment ON assignment.task_id = tasks.id
    LEFT JOIN personal_areas AS area ON area.id = assignment.area_id
    WHERE tasks.id = ? AND tasks.archived = 1 AND tasks.recurrence IS ?`).bind(task.id, task.recurrence).first<Occurrence>();
  if (!archived || !await createOccurrence(d1, archived)) throw recurrenceChanged();
  return removeStoredTask(d1, task, confirmDelete);
}

let inFlight: Promise<{ created: number; nextReadyAt: number | null; warning?: string }> | null = null;

export function createDueOccurrences() {
  inFlight ||= (async () => {
    const d1 = await ensureTaskSchema();
    const candidates = await d1.prepare(`SELECT tasks.*, assignment.area_id, area.jira_option_id FROM tasks
      LEFT JOIN personal_task_areas AS assignment ON assignment.task_id = tasks.id
      LEFT JOIN personal_areas AS area ON area.id = assignment.area_id
      WHERE tasks.recurrence IS NOT NULL AND tasks.archived = 1 AND tasks.recurrence_ready_at <= ?
        AND (tasks.source = 'manual' OR tasks.jira_query_active = 1)
      ORDER BY tasks.recurrence_ready_at LIMIT 10`).bind(Date.now()).all<Occurrence>();
    let created = 0, warning = "";
    for (const task of candidates.results) {
      try { if (await createOccurrence(d1, task) === "created") created++; }
      catch (error) {
        warning = `Unable to repeat “${cleanText(task.title, 255)}”. ${error instanceof Error ? error.message : "The app will retry."}`;
        await d1.prepare("UPDATE tasks SET recurrence_ready_at = ? WHERE id = ? AND archived = 1 AND recurrence IS NOT NULL")
          .bind(Date.now() + 60000, task.id).run();
      }
    }
    const next = await d1.prepare(`SELECT MIN(recurrence_ready_at) AS readyAt FROM tasks
      WHERE recurrence IS NOT NULL AND archived = 1 AND (source = 'manual' OR jira_query_active = 1)`).first<{ readyAt: number | null }>();
    return { created, nextReadyAt: next?.readyAt ?? null, ...(warning ? { warning } : {}) };
  })().finally(() => { inFlight = null; });
  return inFlight;
}
