"use client";

import { useState, type FormEvent } from "react";
import { storageNamespace } from "../../config/settings.mjs";
import type { BoardFilters } from "../../lib/board-tasks";
import type { Task } from "../../lib/task-types";
import { writeTaskDragData } from "../../lib/task-drag";
import { TaskModal } from "./TaskModal";

export type PlanningView = BoardFilters["view"] | "calendar" | "upcoming";
export type FilterSettings = {
  view: PlanningView; query: string; areaId: string; priority: string; tagIds: string[];
  source: "all" | "jira" | "manual"; sort: string; table: boolean;
};
type SavedFilter = FilterSettings & { id: string; name: string };
const filterKey = `${storageNamespace}-saved-filters`;
const views = new Set(["active", "done", "today", "reminders", "overdue", "calendar", "upcoming"]);

function readFilters(): SavedFilter[] {
  try {
    const data = JSON.parse(window.localStorage.getItem(filterKey) || "[]");
    return Array.isArray(data) ? data.filter((item) => item && views.has(item.view) &&
      typeof item.id === "string" && typeof item.name === "string" && typeof item.query === "string" &&
      typeof item.areaId === "string" && ["all", "high", "3", "4"].includes(item.priority) &&
      ["all", "jira", "manual"].includes(item.source) && ["priority", "oldest", "manual"].includes(item.sort) &&
      Array.isArray(item.tagIds) && item.tagIds.every((id: unknown) => typeof id === "string")) : [];
  } catch { return []; }
}

export function SavedFilters({ current, onApply, onClose }: { current: FilterSettings; onApply: (value: FilterSettings) => void; onClose: () => void }) {
  const [saved, setSaved] = useState(readFilters);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  function write(next: SavedFilter[]) {
    try {
      window.localStorage.setItem(filterKey, JSON.stringify(next));
      setSaved(next); setError("");
      return true;
    } catch { setError("This browser could not save the filter on this device."); return false; }
  }
  function add(event: FormEvent) {
    event.preventDefault();
    const label = name.trim(), existing = readFilters();
    if (!label) return;
    if (existing.some((item) => item.name.toLowerCase() === label.toLowerCase())) {
      setError("A saved filter already uses that name."); return;
    }
    if (write([...existing, { ...current, id: crypto.randomUUID(), name: label }])) setName("");
  }
  return <TaskModal title="Saved filters" busy={false} onClose={onClose} compact>
    {!saved.length ? <p className="muted">Save your current view, search, and filters to use them again.</p> : <ul className="saved-filter-list">
      {saved.map((filter) => <li key={filter.id}><button type="button" onClick={() => { onApply(filter); onClose(); }}>{filter.name}</button>
        <button type="button" aria-label={`Delete saved filter ${filter.name}`} onClick={() => write(readFilters().filter(({ id }) => id !== filter.id))}>Delete</button></li>)}
    </ul>}
    {error ? <p className="notice error" role="alert">{error}</p> : null}
    <form className="saved-filter-form" onSubmit={add}>
      <label>Filter name<input required value={name} onChange={(event) => setName(event.target.value)} maxLength={80} /></label>
      <button type="submit" className="primary" disabled={!name.trim()}>Save current view</button>
    </form>
  </TaskModal>;
}

export function TaskTable({ tasks, areaNames, disabled, checked, onToggle, onOpen, onComplete }: {
  tasks: readonly Task[]; areaNames: ReadonlyMap<string, string>; disabled: boolean; checked: ReadonlySet<number>;
  onToggle: (id: number) => void; onOpen: (id: number) => void; onComplete: (task: Task) => void;
}) {
  return <div className="planning-table-scroll">
    <table className="planning-table" aria-label="Task table">
      <thead><tr><th scope="col"><span className="sr-only">Select</span></th><th scope="col">Task</th><th scope="col">Area</th>
        <th scope="col">Priority</th><th scope="col">Scheduled</th><th scope="col">Due date</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{tasks.map((task) => <tr key={task.id} draggable={!disabled && !task.archived} onDragStart={(event) => {
        if (!disabled && !task.archived) writeTaskDragData(event.dataTransfer, task);
      }}>
        <td><input type="checkbox" aria-label={`Select ${task.title}`} checked={checked.has(task.id)} disabled={disabled} onChange={() => onToggle(task.id)} /></td>
        <td className="planning-task-name"><button type="button" onClick={() => onOpen(task.id)}>{task.isSubtask ? <span aria-label="Subtask">↳ </span> : null}{task.title}</button></td>
        <td>{task.areaId ? areaNames.get(task.areaId) || "Unassigned" : "Unassigned"}</td>
        <td>{task.jiraPriority || (task.priority <= 2 ? "High" : task.priority === 3 ? "Medium" : "Low")}</td>
        <td>{task.scheduledFor ? <>{task.scheduledFor}{task.scheduledTime ? ` · ${task.scheduledTime}` : ""}{task.durationMinutes ? ` · ${task.durationMinutes} min` : ""}</> : "—"}</td>
        <td>{task.dueDate || "—"}</td><td>{task.archived ? "Done" : task.state || task.status}</td>
        <td><button type="button" aria-label={task.archived ? `Reopen ${task.title}` : `Complete ${task.title}`} disabled={disabled} onClick={() => onComplete(task)}>{task.archived ? "Reopen" : "Done"}</button></td>
      </tr>)}</tbody>
    </table>
  </div>;
}
