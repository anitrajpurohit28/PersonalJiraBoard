import type { Task } from "./task-types";
import { localCalendarDay, nextUnexcludedRecurrenceDate } from "./task-recurrence.mjs";
import { defaultTaskDurationMinutes } from "./task-schedule.mjs";

export type CalendarView = "month" | "week" | "three-days" | "today";
export type CalendarEvent = { id: string; title: string; start: string; end: string; allDay: boolean; url?: string };
export type CalendarRange = { from: string; to: string };
export type CalendarItem = {
  key: string;
  title: string;
  startMinute: number | null;
  endMinute: number | null;
} & (
  | { kind: "plan" | "deadline" | "repeat"; task: Task; due?: boolean; occurrenceDay?: string }
  | { kind: "event"; event: CalendarEvent }
);

export function calendarDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const result = new Date(0);
  result.setFullYear(year, month - 1, date);
  result.setHours(12, 0, 0, 0);
  return result;
}

function addDays(day: string, days: number) {
  const date = calendarDate(day);
  date.setDate(date.getDate() + days);
  return localCalendarDay(date);
}

export function moveCalendar(day: string, view: CalendarView, direction: -1 | 1) {
  if (view === "today") return day;
  if (view === "month") {
    const first = calendarDate(day.slice(0, 7) + "-01");
    first.setMonth(first.getMonth() + direction);
    return localCalendarDay(first);
  }
  return addDays(day, (view === "week" ? 7 : 3) * direction);
}

export function calendarRange(day: string, view: CalendarView) {
  if (view === "today") return { from: day, to: addDays(day, 1), days: [day] };
  const first = view === "month" ? day.slice(0, 7) + "-01" : day;
  const sinceMonday = (calendarDate(first).getDay() + 6) % 7;
  const from = view === "three-days" ? first : addDays(first, -sinceMonday);
  let to = addDays(from, view === "three-days" ? 3 : 7);
  if (view === "month") {
    const next = moveCalendar(first, "month", 1);
    const nextWeekday = (calendarDate(next).getDay() + 6) % 7;
    to = addDays(next, (7 - nextWeekday) % 7);
  }
  const days: string[] = [];
  for (let cursor = from; cursor < to; cursor = addDays(cursor, 1)) days.push(cursor);
  return { from, to, days };
}

function parseTime(time?: string | null) {
  if (!time || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

export function minuteToTime(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
}

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const dayMinutes = 24 * 60;
const minutesInDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
const validDate = (date: Date) => Number.isFinite(date.getTime());

export function calendarPlannedDay(task: Task) {
  return task.scheduledFor ?? (!task.dueDate && (task.recurrence || task.archived)
    ? task.recurrenceCurrent ?? task.recurrenceAnchor : null);
}

export function calendarItems(tasks: readonly Task[], events: readonly CalendarEvent[], days: readonly string[], includeCompleted = false) {
  const byDay = new Map(days.map((day) => [day, [] as CalendarItem[]]));
  function addTask(day: string, task: Task, kind: "plan" | "repeat", startMinute: number | null) {
    const endMinute = startMinute === null ? null : startMinute + (task.durationMinutes ?? defaultTaskDurationMinutes);
    const item: CalendarItem = {
      kind, key: kind + "-" + task.id, title: task.title, task,
      due: kind === "plan" && task.dueDate === day,
      occurrenceDay: task.recurrence ? day : undefined,
      startMinute, endMinute: endMinute === null ? null : Math.min(endMinute, dayMinutes),
    };
    byDay.get(day)?.push(item);
    if (endMinute !== null && endMinute > dayMinutes) byDay.get(addDays(day, 1))?.push({
      ...item, key: item.key + "-continued", due: false, startMinute: 0, endMinute: endMinute - dayMinutes,
    });
  }
  for (const task of tasks) {
    if (task.archived && !includeCompleted) continue;
    const { id, title, scheduledFor, dueDate } = task;
    const plannedDay = calendarPlannedDay(task);
    const startMinute = scheduledFor ? parseTime(task.scheduledTime) : null;
    if (plannedDay) addTask(plannedDay, task, "plan", startMinute);
    if (dueDate && dueDate !== plannedDay) byDay.get(dueDate)?.push({
      key: "deadline-" + id, title, kind: "deadline", task, startMinute: null, endMinute: null,
    });
    const occurrence = plannedDay ?? dueDate;
    if (task.archived) continue;
    if (task.recurrence && occurrence && days.length) {
      const anchor = task.recurrenceAnchor ?? occurrence;
      const overnight = startMinute !== null && startMinute + (task.durationMinutes ?? defaultTaskDurationMinutes) > dayMinutes;
      const firstVisible = addDays(days[0], overnight ? -2 : -1);
      let after = occurrence > firstVisible ? occurrence : firstVisible;
      const lastVisible = days[days.length - 1];
      while (after < lastVisible) {
        const next = nextUnexcludedRecurrenceDate(task.recurrence, anchor, after, task.recurrenceExcludedDates, task.recurrenceEnd);
        if (!next || next <= after || next > lastVisible) break;
        addTask(next, task, "repeat", startMinute);
        after = next;
      }
    }
  }
  for (const event of events) {
    const { id, title, start, end, allDay } = event;
    if (allDay) {
      if (!dateOnly.test(start) || !dateOnly.test(end)) continue;
      for (const [day, items] of byDay) {
        if (day >= start && day < end) items.push({ key: "event-" + id, title, kind: "event", event, startMinute: null, endMinute: null });
      }
      continue;
    }
    if (dateOnly.test(start) || dateOnly.test(end)) continue;
    const starts = new Date(start);
    const ends = new Date(end);
    if (!validDate(starts) || !validDate(ends) || ends <= starts) continue;
    const firstDay = localCalendarDay(starts);
    const lastDay = localCalendarDay(ends);
    for (const [day, items] of byDay) {
      if (day < firstDay || day > lastDay) continue;
      const startMinute = day === firstDay ? minutesInDay(starts) : 0;
      const endMinute = day === lastDay ? minutesInDay(ends) : dayMinutes;
      if (day === lastDay && day !== firstDay && endMinute === 0) continue;
      items.push({ key: "event-" + id, title, kind: "event", event, startMinute, endMinute: Math.max(startMinute + 1, endMinute) });
    }
  }
  for (const items of byDay.values()) items.sort((a, b) => (a.startMinute ?? -1) - (b.startMinute ?? -1) || a.title.localeCompare(b.title));
  return byDay;
}

// Timed items that overlap share a row's width. A connected group of overlaps
// uses the same number of lanes so shorter blocks stay aligned with longer ones.
export function timeBlocks(items: readonly CalendarItem[]) {
  const groups: Array<{ end: number; laneEnds: number[]; blocks: Array<{ item: CalendarItem; lane: number; from: number; to: number }> }> = [];
  for (const item of items) {
    if (item.startMinute === null || item.endMinute === null) continue;
    const from = item.startMinute;
    const to = Math.min(dayMinutes, Math.max(item.endMinute, from + 20));
    const previous = groups.at(-1);
    const group = previous && from < previous.end ? previous : { end: to, laneEnds: [], blocks: [] };
    if (group !== previous) groups.push(group);
    const available = group.laneEnds.findIndex((end) => end <= from);
    const lane = available === -1 ? group.laneEnds.length : available;
    group.laneEnds[lane] = to;
    group.end = Math.max(group.end, to);
    group.blocks.push({ item, lane, from, to });
  }
  return groups.flatMap(({ blocks, laneEnds }) => blocks.map((block) => ({ ...block, lanes: laneEnds.length })));
}
