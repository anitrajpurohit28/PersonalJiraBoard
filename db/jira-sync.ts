import { ensureTaskSchema } from "./tasks";
import { taskTagAliasStatements } from "../lib/task-tags";
import { taskAreaAliasStatements } from "../lib/task-areas";
import { planPersonalJiraSync, type JiraIssue, type JiraSyncScope, type SyncOptions } from "../lib/jira-sync-plan";
import { jiraCacheChanges, resolveCachedJiraIssues } from "../lib/jira-cache-changes.mjs";
import { readTaskSchedule, type TaskSchedule } from "../lib/task-schedule.mjs";
export type { JiraIssue };

export async function collectUnmigratedJiraSchedules(): Promise<Array<{ key: string; schedule: TaskSchedule }>> {
  const d1 = await ensureTaskSchema();
  const rows = await d1.prepare(`SELECT jira_key, scheduled_for, scheduled_time, duration_minutes FROM tasks
    WHERE source = 'jira' AND jira_query_active = 1 AND jira_schedule_known IS NULL AND scheduled_for IS NOT NULL`)
    .all<{ jira_key: string; scheduled_for: string; scheduled_time: string | null; duration_minutes: number | null }>();
  return rows.results.map((row) => ({
    key: row.jira_key,
    schedule: readTaskSchedule({ scheduledFor: row.scheduled_for, scheduledTime: row.scheduled_time, durationMinutes: row.duration_minutes }),
  }));
}

const deviceTaskFields = ["today_section", "completion_percent", "scheduled_for", "scheduled_time", "duration_minutes", "jira_schedule_known",
  "recurrence", "recurrence_anchor", "recurrence_current", "recurrence_excluded_dates", "recurrence_end", "recurrence_ready_at", "recurrence_job"];

export async function mergePersonalJiraIssues(issues: JiraIssue[], baseUrl: string, accountId: string, scope: JiraSyncScope = { kind: "personal" }, options: SyncOptions = {}) {
  const d1 = await ensureTaskSchema();
  const changes = jiraCacheChanges(options.aliases, options.deletedKeys);
  if (changes.length) {
    const preserved = Object.entries(options.aliases || {}).flatMap(([local, remote]) => [
      ...taskTagAliasStatements(local, remote),
      ...taskAreaAliasStatements(local, remote),
      {
        sql: `UPDATE tasks SET ${deviceTaskFields.map((column) => `${column} = COALESCE(${column}, (SELECT ${column} FROM tasks WHERE jira_key = ?))`).join(", ")}
          WHERE jira_key = ? AND source = 'jira'`,
        params: [...deviceTaskFields.map(() => remote), local],
      },
    ]);
    await d1.batch([...preserved, ...changes].map(({ sql, params }) => d1.prepare(sql).bind(...params)));
  }
  const [removed, aliases] = await Promise.all([
    d1.prepare("SELECT jira_key FROM jira_deleted_tasks").all<{ jira_key: string }>(),
    d1.prepare("SELECT local_key, jira_key FROM jira_task_aliases").all<{ local_key: string; jira_key: string }>(),
  ]);
  issues = resolveCachedJiraIssues(issues, Object.fromEntries(aliases.results.map((row) => [row.local_key, row.jira_key])), removed.results.map((row) => row.jira_key));
  const current = await d1.prepare("SELECT id, jira_key, status, archived, jira_status_category FROM tasks WHERE source = 'jira'")
    .all<{ id: number; jira_key: string; status: string; archived: number; jira_status_category: string | null }>();
  const { statements, ...result } = planPersonalJiraSync(issues, current.results ?? [], baseUrl, accountId, undefined, scope, options);
  if (statements.length) await d1.batch(statements.map(({ sql, params }) => d1.prepare(sql).bind(...params)));
  return { ok: true, ...result };
}
