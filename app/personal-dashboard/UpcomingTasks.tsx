"use client";

import { useState } from "react";
import { calendarDate, calendarItems, minuteToTime } from "../../lib/task-calendar";
import { hasTaskDragData, readTaskDragId, writeTaskDragData } from "../../lib/task-drag";
import { shiftCalendarDay } from "../../lib/task-recurrence.mjs";
import type { Task } from "../../lib/task-types";

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const emptyEvents = [] as const;

export function UpcomingTasks({ tasks, dropTasks, today, disabled, areaNames, onOpen, onCreate, onSchedule }: {
  tasks: readonly Task[]; dropTasks: readonly Task[]; today: string; disabled: boolean;
  areaNames: ReadonlyMap<string, string>; onOpen: (id: number, occurrenceDay?: string) => void;
  onCreate?: (day: string) => void; onSchedule: (task: Task, day: string) => void;
}) {
  const [length, setLength] = useState(7);
  const [target, setTarget] = useState<string | null>(null);
  const dates = Array.from({ length }, (_, index) => shiftCalendarDay(today, index)).filter((day): day is string => day !== null);
  const items = calendarItems(tasks, emptyEvents, dates);
  return <section aria-label="Upcoming tasks" className="upcoming-tasks">
    <header className="upcoming-toolbar">
      <h2>Upcoming</h2>
      <label>Show <select value={length} onChange={(event) => setLength(Number(event.target.value))}>
        <option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option>
      </select></label>
    </header>
    {dates.map((day) => {
      const label = day === today ? "Today" : dayFormat.format(calendarDate(day));
      const entries = items.get(day) || [];
      return <section className="upcoming-day" aria-label={label} data-drop-target={target === day || undefined} key={day}
        onDragOver={(event) => {
          if (!disabled && hasTaskDragData(event.dataTransfer)) {
            event.preventDefault(); event.dataTransfer.dropEffect = "move"; setTarget(day);
          }
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setTarget((current) => current === day ? null : current);
        }}
        onDrop={(event) => {
          setTarget(null);
          if (disabled || !hasTaskDragData(event.dataTransfer)) return;
          event.preventDefault();
          const id = readTaskDragId(event.dataTransfer);
          const task = dropTasks.find((row) => row.id === id && !row.archived);
          if (task) onSchedule(task, day);
        }}>
        <header>
          <h3><time dateTime={day}>{label}</time></h3>
          {onCreate ? <button type="button" disabled={disabled} onClick={() => onCreate(day)} aria-label={`Add task for ${label}`}>+ Add task</button> : null}
        </header>
        {entries.length ? <ul>{entries.map((entry) => {
          if (entry.kind === "event") return null;
          const { task } = entry;
          const kind = entry.kind === "deadline" || entry.due ? "Due"
            : entry.kind === "repeat" ? "Repeat" : "Scheduled";
          const draggable = !disabled && (entry.kind === "plan" || entry.kind === "deadline");
          return <li key={entry.key} draggable={draggable} onDragStart={(event) => {
            if (draggable) writeTaskDragData(event.dataTransfer, task);
          }} onDragEnd={() => setTarget(null)}>
            <button type="button" className="upcoming-title" onClick={() => onOpen(task.id, entry.occurrenceDay)}>{task.title}</button>
            <small>{entry.startMinute === null ? kind : `${minuteToTime(entry.startMinute)} · ${kind}`}</small>
            <small>{(task.areaId && areaNames.get(task.areaId)) || "Unassigned"}</small>
          </li>;
        })}</ul> : <p className="muted">No planned tasks</p>}
      </section>;
    })}
  </section>;
}
