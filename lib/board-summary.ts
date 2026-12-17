import type { Task } from "./task-types";

type TaskLevel = Pick<Task, "isSubtask" | "parentKey">;
export type TaskCounts = { main: number; subtasks: number };

function countTask(counts: TaskCounts, task: TaskLevel) {
  if (task.isSubtask || task.parentKey) counts.subtasks++;
  else counts.main++;
}

export function countTasksByLevel(tasks: readonly TaskLevel[]): TaskCounts {
  const counts = { main: 0, subtasks: 0 };
  for (const task of tasks) countTask(counts, task);
  return counts;
}

export function taskCountLabel(counts?: TaskCounts): string {
  return `(${counts?.main ?? 0}-${counts?.subtasks ?? 0})`;
}

export function pendingAreaCounts(tasks: readonly (TaskLevel & Pick<Task, "areaId" | "archived">)[]): Map<string, TaskCounts> {
  const counts = new Map<string, TaskCounts>();
  for (const task of tasks) {
    if (task.archived) continue;
    const id = task.areaId || "";
    const area = counts.get(id) || { main: 0, subtasks: 0 };
    countTask(area, task);
    counts.set(id, area);
  }
  return counts;
}
