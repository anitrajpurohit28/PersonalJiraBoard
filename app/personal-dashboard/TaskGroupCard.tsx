"use client";

import { LinkedText } from "./LinkedText";
import { TaskProgressLine } from "./TaskProgress";
import { useId, type DragEvent } from "react";
import { taskAgeInDays, taskCreationTime, taskTodayReason, type TaskGroup } from "../../lib/board-tasks";
import { PRIORITIES, type Task } from "../../lib/task-types";
import { hasFiredReminder } from "../../lib/task-reminders";
import { writeTaskDragData } from "../../lib/task-drag";
import { JiraTaskLink, WebJiraLink } from "./JiraTaskLink";
import type { TodayPlacement, TodayPlacementForTask } from "./TodaySections";
const formatDate = (value: string) => new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function TaskAgeBadge({ task, compact = false }: { task: Task; compact?: boolean }) {
  const days = taskAgeInDays(task);
  if (days === null) return null;
  const since = task.source === "jira" && !task.jiraCreatedAt ? "first tracked (Jira creation date unavailable)" : "created";
  const label = `${days} ${days === 1 ? "day" : "days"} since ${since}`;
  const band = days < 7 ? "fresh" : days <= 20 ? "aging" : "old";
  return <span className={`task-age task-age-${band}${compact ? " task-age-compact" : ""}`} title={`${label} · ${new Date(taskCreationTime(task)!).toLocaleString()}`} aria-label={label}>{days}</span>;
}

export function TaskGroupCard({ group, filterSubtasks = false, today, todayAreaNames, todayPlacement, checked, selectedId, disabled, onToggle, onOpen, onMove, onDragStart, onDragEnd, onDrop, onSubtaskDrop, subtasksCollapsed, onToggleSubtasks, onTagFilter, completedSubtasksExpanded, onToggleCompletedSubtasks, onContextMenu, onSyncAttention }: {
  onContextMenu?: (task: Task, event: React.MouseEvent<HTMLElement>) => void;
  onTagFilter: (id: string) => void;
  onSyncAttention: (task: Task) => void;
  group: TaskGroup; filterSubtasks?: boolean; today?: string; todayAreaNames?: ReadonlyMap<string, string>; todayPlacement?: TodayPlacementForTask; checked: Set<number>; disabled: boolean; onToggle: (id: number) => void; onOpen: (id: number) => void; onMove: (task: Task) => void;
  selectedId: number | null; completedSubtasksExpanded: boolean; onToggleCompletedSubtasks: () => void; subtasksCollapsed: boolean; onToggleSubtasks: () => void;
  onDragStart?: (id: number) => void; onDragEnd?: () => void; onDrop?: (event: React.DragEvent<HTMLElement>) => void; onSubtaskDrop?: (before?: number) => boolean;
}) {
  const subtaskListId = useId();
  const task = group.parent, tint = task || group.matches[0] || group.children[0];
  const selectable = new Set(group.matches.map((task) => task.id));
  const children = filterSubtasks ? group.children.filter((child) => selectable.has(child.id)) : group.children;
  const activeChildren = children.filter((child) => !child.archived), completedChildren = children.filter((child) => child.archived);
  const comments = task?.comments?.slice(0, 2) || [];
  const open = () => { if (task) onOpen(task.id); };
  const isOpen = task?.id === selectedId || group.children.some((child) => child.id === selectedId);
  const reminderFired = today ? group.matches.some(hasFiredReminder) : Boolean(task && hasFiredReminder(task)) || group.children.some(hasFiredReminder);
  const todayReason = (row: Task) => today && selectable.has(row.id) ? taskTodayReason(row, today) : "";
  const parentTodayReason = task && todayReason(task);
  const areaLabel = (row: Task) => todayAreaNames
    ? <small className="card-area">Area · {todayAreaNames.get(row.areaId || "") || "Unassigned"}</small>
    : null;
  const parentPlacement = task && selectable.has(task.id) ? todayPlacement?.(task) : undefined;
  function startTaskDrag(event: DragEvent<HTMLElement>, dragged: Task, placement?: TodayPlacement) {
    event.stopPropagation();
    if (disabled || dragged.archived || (event.target instanceof Element && event.target.closest("a[href]"))) return;
    if (placement) { placement.onDragStart(event); return; }
    if (!onDragStart || task?.archived) return;
    writeTaskDragData(event.dataTransfer, dragged);
    onDragStart(dragged.id);
  }
  const renderChild = (child: Task) => {
    const placement = selectable.has(child.id) ? todayPlacement?.(child) : undefined;
    return <div
      className={`card-subtask priority-surface-${child.priority} ${child.archived ? "subtask-done" : ""} ${child.id === selectedId ? "subtask-open" : ""}`}
      data-task-key={child.jiraKey}
      key={child.id}
      onContextMenu={(event) => {
        if (!onContextMenu) return;
        event.preventDefault();
        event.stopPropagation();
        onContextMenu(child, event);
      }}
      draggable={!disabled && !child.archived && Boolean(placement || (onDragStart && !task?.archived))}
      onDragStart={(event) => startTaskDrag(event, child, placement)}
      onDragEnd={(event) => { event.stopPropagation(); (placement?.onDragEnd ?? onDragEnd)?.(); }}
      onDragEnter={todayPlacement ? undefined : (event) => event.preventDefault()}
      onDragOver={todayPlacement ? undefined : (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={onSubtaskDrop ? (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!onSubtaskDrop(child.id)) onDrop?.(event);
      } : undefined}
    >
      <TaskProgressLine value={child.completionPercent} title={child.title} />
      <div className="subtask-line">
        <input type="checkbox" aria-label={`Select ${child.title}`} checked={checked.has(child.id)} disabled={disabled || !selectable.has(child.id)} onChange={() => onToggle(child.id)} />
        <JiraTaskLink jiraKey={child.jiraKey} onOpen={() => onOpen(child.id)} disabled={disabled} />
        <span className="subtask-separator" aria-hidden="true">|</span>
        <button
          type="button"
          className="subtask-title"
          aria-current={child.id === selectedId ? "true" : undefined}
          data-today-task={placement ? child.id : undefined}
          aria-keyshortcuts={placement?.shortcut}
          title={placement?.title}
          onKeyDown={placement?.onKeyDown}
          onClick={() => onOpen(child.id)}
        >{child.title}</button>
        <TaskAgeBadge task={child} compact />
        {placement ? <span className="today-drag-handle" aria-hidden="true" title={placement.title}>⠿</span> : null}
      </div>
      <div className="subtask-meta"><span className="subtask-state">{child.archived ? "✓ " : ""}{child.state || (child.archived ? "Done" : "Active")}</span>{areaLabel(child)}<WebJiraLink jiraKey={child.jiraKey} href={child.jiraUrl} /></div>
      {child.tags?.length ? <div className="card-tags" aria-label={`Tags on ${child.title}`}>{child.tags.map((tag) => <button type="button" key={tag.id} onClick={() => onTagFilter(tag.id)} title={`Filter by ${tag.name}`}>{tag.name}</button>)}</div> : null}
      {todayReason(child) ? <small className="today-reason">{todayReason(child)}</small> : null}
      {child.notifyAt && (!today || !hasFiredReminder(child)) ? <small className="subtask-reminder">{hasFiredReminder(child) ? "Reminder fired" : "Reminder"} · {formatDate(child.notifyAt)}</small> : null}
      {child.syncStatus === "attention" ? <button type="button" className="sync-badge needs-attention" aria-label={`Review sync for ${child.title}`} onClick={() => onSyncAttention(child)}>Sync needs attention</button> : child.syncStatus !== "synced" ? <small className="subtask-pending">Pending sync</small> : null}
      {child.comments?.[0] ? <p className="subtask-comment"><strong>{child.comments[0].author}:</strong> <LinkedText text={child.comments[0].body} /></p> : null}
    </div>;
  };
  return <article
    className={`task-card priority-surface-${tint.priority} ${task && checked.has(task.id) ? "checked" : ""} ${isOpen ? "task-open" : ""} ${reminderFired ? "reminder-due" : ""}`}
    data-task-key={task?.jiraKey || group.key}
    onContextMenu={(event) => {
      if (!task || !onContextMenu) return;
      event.preventDefault();
      event.stopPropagation();
      onContextMenu(task, event);
    }}
    draggable={Boolean(task && !disabled && !task.archived && (parentPlacement || onDragStart))}
    onDragStart={(event) => { if (task) startTaskDrag(event, task, parentPlacement); }}
    onDragEnd={parentPlacement?.onDragEnd ?? onDragEnd}
    onDragOver={todayPlacement ? undefined : (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }}
    onDrop={onDrop}
    onClick={(event) => {
      if (!(event.target as HTMLElement).closest("button,a,input,select,textarea,label,summary") && !window.getSelection()?.toString()) open();
    }}
  >
    {task ? <>
      <TaskProgressLine value={task.completionPercent} title={task.title} />
      <div className="card-top"><input type="checkbox" aria-label={`Select ${task.title}`} checked={checked.has(task.id)} disabled={disabled || !selectable.has(task.id)} onChange={() => onToggle(task.id)} /><span className={`priority priority-${task.priority}`}>{PRIORITIES[task.priority]}</span><span className="source-label issue-links">{task.source === "jira" ? <><JiraTaskLink jiraKey={task.jiraKey} onOpen={open} disabled={disabled} /><WebJiraLink jiraKey={task.jiraKey} href={task.jiraUrl} /></> : "Local"}</span><TaskAgeBadge task={task} />{parentPlacement ? <span className="today-drag-handle" aria-hidden="true" title={parentPlacement.title}>⠿</span> : null}</div>
      <button type="button" className="task-title" aria-current={task.id === selectedId ? "true" : undefined} data-today-task={parentPlacement ? task.id : undefined} aria-keyshortcuts={parentPlacement?.shortcut} title={parentPlacement?.title} onKeyDown={parentPlacement?.onKeyDown} onClick={open}>{task.title}</button>
      {areaLabel(task)}
      {task.tags?.length ? <div className="card-tags" aria-label={`Tags on ${task.title}`}>{task.tags.map((tag) => <button type="button" key={tag.id} onClick={() => onTagFilter(tag.id)} title={`Filter by ${tag.name}`}>{tag.name}</button>)}</div> : null}
      {isOpen ? <span className="open-indicator">{task.id === selectedId ? "Open task" : "Open subtask"}</span> : null}
      {reminderFired ? <span className="reminder-indicator">{(today ? parentTodayReason === "Reminder fired" : hasFiredReminder(task)) ? "Reminder fired" : "Subtask reminder fired"}</span> : null}
      {parentTodayReason && parentTodayReason !== "Reminder fired" ? <span className="today-reason">{parentTodayReason}</span> : null}
      {!selectable.has(task.id) ? <small className="context-parent">Parent shown for context · {task.state || (task.archived ? "Done" : "Active")}</small> : null}
      {task.syncStatus === "attention" ? <button type="button" className="sync-badge needs-attention" title={task.syncError} aria-label={`Review sync for ${task.title}`} onClick={() => onSyncAttention(task)}>Sync needs attention</button> : task.syncStatus !== "synced" && task.source === "jira" ? <p className="sync-badge">Saved on this device</p> : null}
      {task.notes ? <p className="notes-preview">{task.notes}</p> : null}
      {comments.length ? <section className="card-comments" aria-label={`Recent comments on ${task.title}`}><h3>Recent comments</h3>{comments.map((comment) => <div className="card-comment" key={comment.id}><small>{comment.author}{comment.updatedAt ? ` · ${formatDate(comment.updatedAt)}` : ""}{comment.pending ? " · Pending sync" : ""}</small><p><LinkedText text={comment.body} /></p></div>)}</section> : null}
    </> : <h3 className="orphan-heading">Subtasks · {group.key === "parent:unavailable" ? "Parent not cached" : group.key.replace(/^parent:/, "")}</h3>}
    {children.length ? <section className="card-subtasks" onDragOver={todayPlacement ? undefined : (event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={onSubtaskDrop ? (event) => { event.preventDefault(); event.stopPropagation(); if (!onSubtaskDrop()) onDrop?.(event); } : undefined} aria-label={`Subtasks of ${task?.title || "uncached parent"}`}><button type="button" className="subtask-disclosure" aria-expanded={!subtasksCollapsed} aria-controls={subtaskListId} aria-label={`${subtasksCollapsed ? "Expand" : "Collapse"} subtasks of ${task?.title || "uncached parent"}`} onClick={onToggleSubtasks}><span className="subtask-chevron" aria-hidden="true">{subtasksCollapsed ? "▸" : "▾"}</span><span>Subtasks{filterSubtasks && children.length < group.children.length ? ` · ${children.length} matching` : ""}</span><span className="subtask-count">{group.children.filter((child) => child.archived).length}/{group.children.length} done</span></button><div id={subtaskListId} hidden={subtasksCollapsed}>{activeChildren.map(renderChild)}{completedChildren.length ? <details className="completed-subtasks card-completed-subtasks" open={completedSubtasksExpanded} onToggle={(event) => { if (event.currentTarget.open !== completedSubtasksExpanded) onToggleCompletedSubtasks(); }}><summary>Completed subtasks ({completedChildren.length})</summary>{completedChildren.map(renderChild)}</details> : null}</div></section> : null}
    {task ? <>
      {task.dueDate ? <p className="task-due">Due {task.dueDate}</p> : null}
      <div className="card-footer"><span>{task.notifyAt ? `${hasFiredReminder(task) ? "Reminder fired" : "Reminder"} · ${formatDate(task.notifyAt)}` : task.state ?? ""}</span>{!today || selectable.has(task.id) ? <button type="button" onClick={() => onMove(task)} disabled={disabled} aria-label={`${task.archived ? "Restore" : "Mark done"}: ${task.title}`}>{task.archived ? "Restore" : "Done"}</button> : null}</div>
    </> : <p className="muted">The parent is outside the cached board. Open a subtask to view its details.</p>}
  </article>;
}
