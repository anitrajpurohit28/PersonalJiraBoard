import type { Task } from "./task-types";


export type TaskGroup = { key: string; parent: Task | null; children: Task[]; matches: Task[] };
export type BoardFilters = { view: "active" | "done" | "today" | "reminders" | "overdue"; source: string; priority: string; state: string; query: string; tagIds?: readonly string[]; areaId?: string | null };
type SearchTerm = { field: string; value: string; exclude: boolean; phrase: boolean };
const normalize = (value: unknown) => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
const compact = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, "");
const priorityName = (priority: number) => priority <= 2 ? "high" : priority === 3 ? "medium" : "low";
const searchable = (task: Task) => [task.title, task.jiraKey.startsWith("local:") ? "pending sync" : task.jiraKey, task.description, task.notes, task.state, task.jiraPriority, priorityName(task.priority), task.projectKey, task.issueType, task.parentKey?.startsWith("local:") ? "pending parent" : task.parentKey, task.dueDate, ...task.labels, ...(task.tags || []).map((tag) => tag.name), ...task.updates.map((update) => update.body), ...(task.comments || []).flatMap((comment) => [comment.body, comment.author])].map(normalize);
export function parseTaskSearch(query: string): SearchTerm[] {
  return [...query.matchAll(/(-?)(?:([a-z]+):)?(?:"([^"]*)"|([^\s]+))/gi)].map((match) => ({ field: (match[2] || "").toLowerCase(), value: normalize(match[3] ?? match[4]), exclude: match[1] === "-", phrase: match[3] !== undefined })).filter((term) => term.value);
}
function contains(values: unknown[], term: SearchTerm) {
  return values.map(normalize).some((value) => value.includes(term.value) || (!term.phrase && compact(term.value).length > 0 && compact(value).includes(compact(term.value))));
}
function termMatches(task: Task, term: SearchTerm, today: string) {
  switch (term.field) {
    case "key": return contains([task.jiraKey.startsWith("local:") ? "pending" : task.jiraKey], term);
    case "title": return contains([task.title], term);
    case "description": return contains([task.description], term);
    case "status": return contains([task.state, task.status], term);
    case "priority": return contains([task.jiraPriority, priorityName(task.priority), task.priority], term);
    case "label": return contains(task.labels, term);
    case "tag": return contains((task.tags || []).map((tag) => tag.name), term);
    case "comment": return contains((task.comments || []).map((comment) => comment.body), term);
    case "due": return term.value === "overdue" ? isTaskOverdue(task, today) : term.value === "today" ? task.dueDate === today : contains([task.dueDate], term);
    case "has": return term.value === "comments" ? Boolean(task.comments?.length) : term.value === "notes" ? Boolean(task.notes || task.updates.length) : term.value === "due" ? Boolean(task.dueDate) : term.value === "tags" ? Boolean(task.tags?.length) : false;
    case "is": return term.value === "subtask" ? Boolean(task.isSubtask || task.parentKey) : term.value === "done" ? task.archived : term.value === "pending" ? task.syncStatus !== "synced" : false;
    default: return contains(searchable(task), { ...term, value: term.field ? `${term.field}:${term.value}` : term.value });
  }
}
export function localDay(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
export function isTaskOverdue(task: Pick<Task, "dueDate" | "archived">, today = localDay()): boolean {
  return Boolean(!task.archived && task.dueDate && task.dueDate < today);
}
const todayReasons = ["Reminder fired", "Overdue", "Due today", "Planned for today", ""] as const;
const reminderFired = (task: Task) => Boolean(!task.archived && task.notifyAt && task.notifyFired);
function todayRank(task: Task, today: string) {
  if (reminderFired(task)) return 0;
  if (isTaskOverdue(task, today)) return 1;
  if (!task.archived && task.dueDate === today) return 2;
  return !task.archived && task.scheduledFor === today ? 3 : 4;
}
export function taskTodayReason(task: Task, today: string) {
  return todayReasons[todayRank(task, today)];
}
export function sortTodayGroups(groups: TaskGroup[], sort: string, today: string): TaskGroup[] {
  const rank = (group: TaskGroup) => Math.min(...group.matches.map((task) => todayRank(task, today)));
  return sortTaskGroups(groups, sort, today).sort((a, b) => rank(a) - rank(b));
}

export const TODAY_SECTIONS = [
  { id: "asap", label: "ASAP/Urgent" },
  { id: "first-half", label: "First Half" },
  { id: "second-half", label: "Second Half" },
  { id: "anytime", label: "Anytime" },
] as const;

export type TodaySection = (typeof TODAY_SECTIONS)[number]["id"];

export function isTodaySection(value: unknown): value is TodaySection {
  return TODAY_SECTIONS.some(({ id }) => id === value);
}

function sectionFor(task: Task, day: string): TodaySection {
  if (isTodaySection(task.todaySection)) return task.todaySection;
  const reason = taskTodayReason(task, day);
  return reason === "Overdue" || reason === "Reminder fired" ? "asap" : "anytime";
}

export function splitTodaySections(groups: TaskGroup[], day: string) {
  const sections = TODAY_SECTIONS.map((section) => ({ ...section, groups: [] as TaskGroup[], count: 0 }));
  for (const group of groups) {
    const matchesBySection = new Map<TodaySection, Task[]>();
    for (const task of group.matches) {
      const id = sectionFor(task, day);
      const matches = matchesBySection.get(id);
      if (matches) matches.push(task);
      else matchesBySection.set(id, [task]);
    }
    for (const section of sections) {
      const matches = matchesBySection.get(section.id);
      if (!matches) continue;
      // A parent can appear as context in multiple sections, but each matching item is counted once.
      section.groups.push({ ...group, matches });
      section.count += matches.length;
    }
  }
  return sections;
}

export function matchesTaskSearch(tasks: Task[], query: string, today = localDay()) {
  return parseTaskSearch(query).every((term) => term.exclude ? !tasks.some((task) => termMatches(task, term, today)) : tasks.some((task) => termMatches(task, term, today)));
}
export function groupBoardTasks(tasks: Task[]): TaskGroup[] {
  const byKey = new Map(tasks.map((task) => [task.jiraKey, task]));
  const groups = new Map<string, TaskGroup>();
  for (const task of tasks) {
    let root = task;
    const seen = new Set([root.jiraKey]);
    while (root.parentKey && byKey.has(root.parentKey) && !seen.has(root.parentKey)) { seen.add(root.parentKey); root = byKey.get(root.parentKey)!; }
    const unavailable = Boolean((root.parentKey && !byKey.has(root.parentKey)) || (root.isSubtask && !root.parentKey));
    const key = unavailable ? `parent:${root.parentKey || "unavailable"}` : root.jiraKey;
    const group = groups.get(key) || { key, parent: unavailable ? null : root, children: [], matches: [] };
    if (!group.parent || task.id !== group.parent.id) group.children.push(task);
    groups.set(key, group);
  }
  return [...groups.values()];
}
export function filterTaskGroups(groups: TaskGroup[], filters: BoardFilters, today = localDay()): TaskGroup[] {
  const selectedTags = [...new Set(filters.tagIds || [])];
  const statusView = filters.view === "active" || filters.view === "done";
  return groups.flatMap((group) => {
    const owner = group.parent || group.children[0];
    if (statusView && filters.areaId !== undefined && (owner?.areaId || null) !== (filters.areaId || null)) return [];
    const members = [...(group.parent ? [group.parent] : []), ...group.children];
    // A completed child stays with its parent, until that parent is completed.
    if (statusView && group.parent && group.parent.archived !== (filters.view === "done")) return [];
    const matchesView = (task: Task) => {
      if (filters.view === "today") return Boolean(taskTodayReason(task, today));
      if (filters.view === "overdue") return isTaskOverdue(task, today);
      if (filters.view === "reminders") return !task.archived && Boolean(task.notifyAt);
      return Boolean(group.parent) || task.archived === (filters.view === "done");
    };
    const matches = members.filter((task) => matchesView(task) && (filters.source === "all" || task.source === filters.source) && (filters.priority === "all" || (filters.priority === "high" ? task.priority <= 2 : task.priority === Number(filters.priority))) && (filters.state === "all" || task.state === filters.state) && selectedTags.every((id) => task.tags?.some((tag) => tag.id === id)));
    return matches.length && matchesTaskSearch(members, filters.query, today) ? [{ ...group, matches }] : [];
  });
}

type TaskCreation = Pick<Task, "createdAt" | "jiraCreatedAt">;
export function taskCreationTime(task: TaskCreation): number | null {
  for (const value of [task.jiraCreatedAt, task.createdAt]) {
    if (!value) continue;
    // SQLite CURRENT_TIMESTAMP is UTC even though it has no timezone suffix.
    const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value.replace(" ", "T")}Z` : value);
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return null;
}
export function taskAgeInDays(task: TaskCreation, now = Date.now()): number | null {
  const createdAt = taskCreationTime(task);
  return createdAt === null ? null : Math.max(0, Math.floor((now - createdAt) / 86_400_000));
}

// Stable local IDs record the order children were added to this app. Jira can
// return them in any order or replace a temporary key during synchronization.
// Unfinished children come first. Within each section, a saved drag order
// takes precedence and newly created children append after existing ones.
export function orderSubtasks<T extends Pick<Task, "id" | "manualOrder" | "createdAt" | "jiraCreatedAt"> & Partial<Pick<Task, "archived" | "notifyAt" | "notifyFired">>>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    return Number(Boolean(a.archived)) - Number(Boolean(b.archived)) || Number(Boolean(!b.archived && b.notifyAt && b.notifyFired)) - Number(Boolean(!a.archived && a.notifyAt && a.notifyFired)) || compareManualOrder(a, b) || a.id - b.id;
  });
}
// Hidden completed children are not included in board bulk actions.
export function selectableGroupTasks(group: TaskGroup, showCompleted: boolean): Task[] {
  return group.matches.filter((task) => task.id === group.parent?.id || !task.archived || showCompleted);
}
function compareManualOrder(a: Pick<Task, "manualOrder">, b: Pick<Task, "manualOrder">) {
  if (a.manualOrder == null) return b.manualOrder == null ? 0 : 1;
  if (b.manualOrder == null) return -1;
  return a.manualOrder - b.manualOrder;
}

// Fired reminders override every sort. Otherwise Priority is High → Medium → Low. Days keeps
// overdue tasks and fired reminders first; due dates are local calendar days.
export function sortTaskGroups(groups: TaskGroup[], sort: string, today = localDay()): TaskGroup[] {
  const needsAttention = (task: Task) => reminderFired(task) || isTaskOverdue(task, today);
  const groupHasReminder = (group: TaskGroup) => Boolean(group.parent && reminderFired(group.parent)) || group.children.some(reminderFired);
  const groupNeedsAttention = (group: TaskGroup) => Boolean((group.parent && needsAttention(group.parent)) || group.children.some(needsAttention));
  return groups.map((group) => ({ ...group, children: orderSubtasks(group.children) })).sort((a, b) => {
    const left = a.parent || a.matches[0] || a.children[0], right = b.parent || b.matches[0] || b.children[0];
    const reminderFirst = Number(groupHasReminder(b)) - Number(groupHasReminder(a));
    if (reminderFirst) return reminderFirst;
    if (sort === "manual") return compareManualOrder(left, right) || right.id - left.id;
    // Use Jira's creation timestamp rather than cache insertion order. Older
    // imported tasks can have newer local IDs; equal or missing times use a stable ID tie-break.
    const oldestFirst = (taskCreationTime(left) ?? Infinity) - (taskCreationTime(right) ?? Infinity) || left.id - right.id;
    if (sort === "oldest") return Number(groupNeedsAttention(b)) - Number(groupNeedsAttention(a)) || oldestFirst;
    return Math.max(2, left.priority) - Math.max(2, right.priority) || oldestFirst;
  });
}
