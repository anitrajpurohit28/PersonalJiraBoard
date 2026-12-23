"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import type { Task } from "../../lib/task-types";
import { hasTaskDragData, readTaskDragId, writeTaskDragId } from "../../lib/task-drag";
import { calendarDate, calendarItems, calendarPlannedDay, calendarRange, minuteToTime, moveCalendar, timeBlocks, type CalendarEvent, type CalendarItem, type CalendarRange, type CalendarView } from "../../lib/task-calendar";
import "../styles/board-calendar.css";

export type { CalendarEvent } from "../../lib/task-calendar";

type BoardCalendarProps = {
  tasks: readonly Task[];
  dropTasks?: readonly Task[];
  today: string;
  initialView?: CalendarView;
  disabled?: boolean;
  events?: readonly CalendarEvent[];
  onOpenTask: (id: number, occurrenceDay?: string) => void;
  onCreateTask?: (day: string, time?: string) => void;
  onScheduleTask?: (task: Task, day: string, time?: string) => void;
  onCompleteTask?: (task: Task) => void;
  onRangeChange?: (range: CalendarRange) => void;
  calendarConnection?: ReactNode;
};

const views: Array<{ id: CalendarView; label: string }> = [
  { id: "month", label: "Month" }, { id: "week", label: "Week" }, { id: "three-days", label: "3 days" }, { id: "today", label: "Today" },
];
const noEvents: readonly CalendarEvent[] = [];
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const weekLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayStart = calendarDate("2000-01-01");
dayStart.setHours(0, 0, 0, 0);
const hourCount = 24;
const hours = Array.from({ length: hourCount }, (_, hour) => hour);
const hourHeight = 60;

function readableTime(minute: number) {
  return timeLabel.format(new Date(dayStart.getTime() + minute * 60_000));
}

function eventLink(url?: string) {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch { return null; }
}

function CalendarEntry({ item, disabled, canDrag, onOpenTask, onCompleteTask, onDragEnd }: {
  item: CalendarItem;
  disabled: boolean;
  canDrag: boolean;
  onOpenTask: BoardCalendarProps["onOpenTask"];
  onCompleteTask?: BoardCalendarProps["onCompleteTask"];
  onDragEnd: () => void;
}) {
  const time = item.startMinute === null ? "" : readableTime(item.startMinute);
  const badge = item.kind === "deadline" || ("due" in item && item.due) ? "Due"
    : item.kind === "repeat" ? "Repeats" : "";
  let hint = item.title;
  if (time) hint += " · " + time + (item.endMinute === null ? "" : " – " + readableTime(item.endMinute));
  if (item.kind === "event") hint += " · Google Calendar";
  else if (badge) hint += " · " + badge;
  if ("occurrenceDay" in item && item.occurrenceDay) hint += " · " + fullDate.format(calendarDate(item.occurrenceDay));
  const contents = <>{time ? <span className="pjb-calendar-entry-time">{time}</span> : null}
    <span className="pjb-calendar-entry-title">{item.title}</span>{badge ? <span className="pjb-calendar-entry-badge">{badge}</span> : null}</>;
  if (item.kind === "event") {
    const url = eventLink(item.event.url);
    return <div className="pjb-calendar-entry pjb-calendar-event" title={hint}>
      {url ? <a className="pjb-calendar-entry-open" href={url} target="_blank" rel="noreferrer">{contents}</a>
        : <span className="pjb-calendar-entry-open">{contents}</span>}
    </div>;
  }
  const task = item.task;
  const draggable = canDrag && item.kind !== "repeat" && !disabled && !task.archived;
  return <div className={"pjb-calendar-entry pjb-calendar-" + item.kind + " priority-surface-" + task.priority + (task.archived ? " pjb-calendar-completed" : "")}
    title={hint} draggable={draggable} onDragStart={(event) => {
      if (!draggable) { event.preventDefault(); return; }
      writeTaskDragId(event.dataTransfer, task.id);
      event.dataTransfer.effectAllowed = "move";
    }} onDragEnd={onDragEnd}>
    <button type="button" className="pjb-calendar-entry-open" onClick={() => onOpenTask(task.id, item.occurrenceDay)}>{contents}</button>
    {onCompleteTask && !task.archived && (item.kind === "plan" || item.kind === "deadline") ? <button type="button" className="pjb-calendar-complete" disabled={disabled}
      title="Mark done" aria-label={"Mark " + item.title + " done"} onClick={() => onCompleteTask(task)}>✓</button> : null}
  </div>;
}

export function BoardCalendar({
  tasks, dropTasks = tasks, today, initialView = "month", disabled = false, events = noEvents, onOpenTask, onCreateTask, onScheduleTask, onCompleteTask, onRangeChange, calendarConnection,
}: BoardCalendarProps) {
  const [date, setDate] = useState(today);
  const [view, setView] = useState<CalendarView>(initialView);
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [dropTarget, setDropTarget] = useState<{ day: string; minute: number | null } | null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const calendarDay = view === "today" ? today : date;
  const { from, to, days } = useMemo(() => calendarRange(calendarDay, view), [calendarDay, view]);
  const items = useMemo(() => calendarItems(tasks, events, days, includeCompleted), [tasks, events, days, includeCompleted]);
  const unscheduled = tasks.filter((task) => !task.archived && !calendarPlannedDay(task));
  const heading = view === "month" ? monthName.format(calendarDate(date))
    : view === "today" ? fullDate.format(calendarDate(today))
    : weekLabel.formatRange(calendarDate(from), calendarDate(days[days.length - 1]));

  useEffect(() => { onRangeChange?.({ from, to }); }, [from, to, onRangeChange]);
  useEffect(() => { if (view !== "month" && timeline.current) timeline.current.scrollTop = hourHeight * 8; }, [view]);

  const entry = (item: CalendarItem) => <CalendarEntry item={item} disabled={disabled} canDrag={Boolean(onScheduleTask)} onOpenTask={onOpenTask}
    onCompleteTask={onCompleteTask} onDragEnd={() => setDropTarget(null)} key={item.key} />;
  function getSlotMinute(clientY: number, column: HTMLElement) {
    const quarterHour = Math.max(0, Math.min(95, Math.floor((clientY - column.getBoundingClientRect().top) / hourHeight * 4)));
    return quarterHour * 15;
  }
  function dayDrop(day: string, timed = false) {
    return {
      "data-drop-target": (dropTarget?.day === day && (dropTarget.minute !== null) === timed) || undefined,
      onDragOver(event: DragEvent<HTMLElement>) {
        if (disabled || !onScheduleTask || !hasTaskDragData(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const minute = timed ? getSlotMinute(event.clientY, event.currentTarget) : null;
        setDropTarget((current) => current?.day === day && current.minute === minute ? current : { day, minute });
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget((current) => current?.day === day && (current.minute !== null) === timed ? null : current);
      },
      onDrop(event: DragEvent<HTMLElement>) {
        setDropTarget(null);
        if (disabled || !onScheduleTask || !hasTaskDragData(event.dataTransfer)) return;
        event.preventDefault();
        const taskId = readTaskDragId(event.dataTransfer);
        const task = dropTasks.find((task) => task.id === taskId && !task.archived);
        if (task) onScheduleTask(task, day, timed ? minuteToTime(getSlotMinute(event.clientY, event.currentTarget)) : undefined);
      },
    };
  }

  function dayHeading(day: string, showWeekday = false) {
    const dayDate = calendarDate(day);
    return <header className="pjb-calendar-day-header">
      {showWeekday ? <span>{weekday.format(dayDate)}</span> : null}
      <time dateTime={day} aria-current={day === today ? "date" : undefined}>{dayDate.getDate()}</time>
      {onCreateTask ? <button type="button" className="pjb-calendar-add" aria-label={"Add task on " + fullDate.format(dayDate)} title="Add task"
        disabled={disabled} onClick={() => onCreateTask(day)}>+</button> : null}
    </header>;
  }

  return <section className="pjb-calendar" aria-label="Calendar">
    <header className="pjb-calendar-toolbar">
      <div className="pjb-calendar-period">
        <h2 aria-live="polite">{heading}</h2>
        {view !== "today" ? <div className="pjb-calendar-navigation">
          <button type="button" aria-label="Previous period" onClick={() => setDate((current) => moveCalendar(current, view, -1))}>‹</button>
          <button type="button" onClick={() => setDate(today)}>Go to today</button>
          <button type="button" aria-label="Next period" onClick={() => setDate((current) => moveCalendar(current, view, 1))}>›</button>
        </div> : <button type="button" onClick={() => {
          const now = new Date();
          if (timeline.current) timeline.current.scrollTop = Math.max(0, now.getHours() - 1) * hourHeight;
        }}>Go to now</button>}
      </div>
      <div className="pjb-calendar-views">
        <label className="pjb-calendar-show-completed"><input type="checkbox" checked={includeCompleted}
          onChange={(event) => setIncludeCompleted(event.target.checked)} /> Show completed</label>
        {calendarConnection}
        <div className="segmented" role="group" aria-label="Calendar layout">{views.map(({ id, label }) =>
          <button type="button" key={id} className={view === id ? "active" : ""} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</div>
      </div>
    </header>
    {view !== "today" && unscheduled.length && onScheduleTask ? <details className="pjb-calendar-unscheduled">
      <summary>Unscheduled <span>({unscheduled.length})</span></summary>
      <div className="pjb-calendar-unscheduled-items">
        {unscheduled.map((task) => entry({ key: "unscheduled-" + task.id, title: task.title, kind: "plan", task, startMinute: null, endMinute: null }))}
      </div>
    </details> : null}
    {view === "month" ? <div className="pjb-calendar-month-scroll">
      <div className="pjb-calendar-month">
        <div className="pjb-calendar-weekdays">{days.slice(0, 7).map((day) => <span key={day}>{weekday.format(calendarDate(day))}</span>)}</div>
        <div className="pjb-calendar-month-grid">{days.map((day) => <section key={day} className="pjb-calendar-month-day"
          aria-label={fullDate.format(calendarDate(day))} data-outside-month={day.slice(0, 7) !== date.slice(0, 7) || undefined} {...dayDrop(day)}>
          {dayHeading(day)}
          <div className="pjb-calendar-day-items">{items.get(day)?.map(entry)}</div>
        </section>)}</div>
      </div>
    </div> : <div className="pjb-calendar-timeline-scroll" ref={timeline} role="region"
      aria-label={view === "today" ? "Today's timeline" : "Calendar timeline"} tabIndex={0}>
      <div className="pjb-calendar-timeline" data-view={view} style={{ "--calendar-days": days.length, "--calendar-hour": hourHeight + "px" } as CSSProperties}>
        <div className="pjb-calendar-sticky">
          <div className="pjb-calendar-timeline-row pjb-calendar-timeline-dates"><span />{days.map((day) =>
            <section key={day} aria-label={fullDate.format(calendarDate(day))}>{dayHeading(day, true)}</section>)}</div>
          <div className="pjb-calendar-timeline-row pjb-calendar-all-day">
            <span className="pjb-calendar-all-day-label">All day</span>{days.map((day) => <div key={day} className="pjb-calendar-day-items" {...dayDrop(day)}
              aria-label={"All-day entries for " + fullDate.format(calendarDate(day))}>{items.get(day)?.filter((item) => item.startMinute === null).map(entry)}</div>)}
          </div>
        </div>
        <div className="pjb-calendar-timeline-row pjb-calendar-hour-grid">
          <div className="pjb-calendar-hour-labels" aria-hidden="true">{hours.map((hour) => <span key={hour}>{readableTime(hour * 60)}</span>)}</div>
          {days.map((day) => <section key={day} className="pjb-calendar-hour-column" aria-label={"Timed entries for " + fullDate.format(calendarDate(day))} {...dayDrop(day, true)}>
            {onCreateTask && hours.map((hour) => <button className="pjb-calendar-hour-create" type="button" key={hour} tabIndex={-1}
              aria-label={"Add task on " + fullDate.format(calendarDate(day)) + " at " + readableTime(hour * 60)} disabled={disabled}
              onClick={(event) => onCreateTask(day, event.detail > 0
                ? minuteToTime(getSlotMinute(event.clientY, event.currentTarget.parentElement!))
                : minuteToTime(hour * 60))} />)}
            {timeBlocks(items.get(day) || []).map(({ item, lane, lanes, from, to }) => <div className="pjb-calendar-timed-item" key={item.key}
              style={{ top: from / 60 * hourHeight, height: (to - from) / 60 * hourHeight, left: lane / lanes * 100 + "%", width: 100 / lanes + "%" }}>{entry(item)}</div>)}
            {dropTarget?.day === day && dropTarget.minute !== null ? <div className="pjb-calendar-drop-slot"
              style={{ top: dropTarget.minute / 60 * hourHeight }} aria-hidden="true">{readableTime(dropTarget.minute)}</div> : null}
          </section>)}
        </div>
      </div>
    </div>}
    <footer className="pjb-calendar-legend" aria-label="Calendar entry key">
      <span data-kind="plan">Planned</span><span data-kind="deadline">Due date</span>
      {tasks.some((task) => task.recurrence && !task.archived) ? <span data-kind="repeat">Future repeat</span> : null}
      {events.length ? <span data-kind="event">Google Calendar</span> : null}
    </footer>
  </section>;
}
