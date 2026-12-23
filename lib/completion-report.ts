import type { TaskGroup } from "./board-tasks";
import type { Task } from "./task-types";

const reportMonths = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export function completionDay(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const sqliteTimestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value);
  const date = new Date(sqliteTimestamp ? `${value.replace(" ", "T")}Z` : value);
  if (!Number.isFinite(date.getTime())) return null;
  if (value.length === 10) return date.toISOString().startsWith(value) ? value : null;
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function completedTaskMonths(groups: readonly TaskGroup[]) {
  const months = new Map<string, TaskGroup[]>();
  const monthOf = (task: Task) => completionDay(task.completedAt)?.slice(0, 7) ?? "";
  function add(key: string, group: TaskGroup) {
    const rows = months.get(key);
    if (rows) rows.push(group);
    else months.set(key, [group]);
  }

  for (const group of groups) {
    if (group.parent) {
      add(monthOf(group.parent), group);
      continue;
    }
    // Without a cached parent, place each matching child in its own month.
    const orphanMonths = new Map<string, Task[]>();
    for (const child of group.matches) {
      const key = monthOf(child);
      const siblings = orphanMonths.get(key);
      if (siblings) siblings.push(child);
      else orphanMonths.set(key, [child]);
    }
    for (const [key, children] of orphanMonths) add(key, { ...group, children, matches: children });
  }

  return [...months].sort(([a], [b]) => b.localeCompare(a)).map(([key, groups]) => ({
    key,
    label: key ? monthFormat.format(new Date(`${key}-01T00:00:00Z`)) : "Completion date unavailable",
    groups,
  }));
}

type DatedCompletion = { task: Task; day: string };
export function datedCompletions(tasks: readonly Task[], areaId: string) {
  const dated: DatedCompletion[] = [];
  let undated = 0;
  for (const task of tasks) {
    if (!task.archived || (task.areaId ?? "") !== areaId) continue;
    const day = completionDay(task.completedAt);
    if (day) dated.push({ task, day });
    else undated++;
  }
  dated.sort((a, b) => b.day.localeCompare(a.day) || b.task.id - a.task.id);
  return { dated, undated };
}

export function completionGoals(completions: readonly { day: string }[], today: string) {
  const monday = new Date(today + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekStart = monday.toISOString().slice(0, 10);
  return completions.reduce((counts, { day }) => {
    if (day === today) counts.daily++;
    if (day >= weekStart && day <= today) counts.weekly++;
    return counts;
  }, { daily: 0, weekly: 0 });
}

function financialYear(day: string) {
  const year = Number(day.slice(0, 4));
  return day.slice(5, 7) < "04" ? year - 1 : year;
}

export function financialYearReports(completions: readonly DatedCompletion[], today: string) {
  const currentYear = financialYear(today);
  const previousYearCutoff = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const completionsByYear = new Map<number, string[]>();
  let firstYear = currentYear;
  let lastYear = currentYear;
  for (const { day } of completions) {
    const year = financialYear(day);
    firstYear = Math.min(firstYear, year);
    lastYear = Math.max(lastYear, year);
    const dates = completionsByYear.get(year);
    if (dates) dates.push(day);
    else completionsByYear.set(year, [day]);
  }

  const reports = [];
  for (let year = lastYear; year >= firstYear; year--) {
    const days = completionsByYear.get(year) ?? [];
    const months = reportMonths.map((label) => ({ label, count: 0 }));
    for (const day of days) months[(Number(day.slice(5, 7)) + 8) % 12].count++;
    const yearToDate = year === currentYear;
    const previousDays = completionsByYear.get(year - 1) ?? [];
    const previousTotal = yearToDate ? previousDays.filter((day) => day <= previousYearCutoff).length : previousDays.length;
    const comparisonTotal = yearToDate ? days.filter((day) => day <= today).length : days.length;
    reports.push({
      year, months, total: days.length, yearToDate,
      comparison: year > firstYear ? { difference: comparisonTotal - previousTotal, previousTotal } : null,
    });
  }
  return reports;
}

export function completionRows(completions: readonly DatedCompletion[], from: string, to: string, areas: ReadonlyMap<string, string>) {
  return completions.filter(({ day }) => day >= from && day <= to).map(({ task, day }) => ({
    id: task.id,
    day,
    title: task.title,
    area: areas.get(task.areaId ?? "") ?? "Unassigned",
    type: task.isSubtask || task.parentKey ? "Subtask" : "Main task",
    key: task.source === "jira" && !task.jiraKey.startsWith("local:") ? task.jiraKey : "",
  }));
}

export function completionCsv(rows: ReturnType<typeof completionRows>) {
  return formatCsv([
    ["Completed", "Task", "Area", "Type", "Jira key"],
    ...rows.map(({ day, title, area, type, key }) => [day, title, area, type, key]),
  ]);
}

export function monthlyTotalsCsv(reports: ReturnType<typeof financialYearReports>, areaName: string) {
  return formatCsv([
    ["Area", "Financial year", "Month", "Completed"],
    ...reports.flatMap(({ year, months }) => months.map(({ label, count }, index) => [
      areaName, `FY ${year}`, `${label} ${index < 9 ? year : year + 1}`, String(count),
    ])),
  ]);
}

function formatCsv(table: string[][]) {
  return "\uFEFF" + table.map((row) => row.map((value) => {
    // Keep task titles and area names literal when opened in a spreadsheet.
    const text = /^\s*[=+\-@＝＋－＠]/u.test(value) ? `'${value}` : value;
    return `"${text.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n") + "\r\n";
}
