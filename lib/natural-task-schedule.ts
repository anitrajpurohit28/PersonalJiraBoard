import type { TaskArea } from "./task-areas";
import type { TaskRecurrence } from "./task-recurrence.mjs";

type ScheduleMatch = {
  title: string;
  phrase: string;
  day: string;
  time: string | null;
  kind: "schedule" | "deadline" | "reminder";
  recurrence: TaskRecurrence | null;
};

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const abbreviations = (names: string[]) => names.flatMap((name) => name.length > 3 ? [name, name.slice(0, 3)] : [name]).join("|");
const weekday = `(?:${abbreviations(weekdays)})`;
const month = `(?:${abbreviations(months)}|sept)`;
const dayOfMonth = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
const absoluteDay = String.raw`(?:[1-9]\d{3}-\d{2}-\d{2}|${month}\s+${dayOfMonth}|${dayOfMonth}\s+${month})(?:(?:,\s*|\s+)[1-9]\d{3})?`;
const relativeDay = String.raw`(?:the day after tomorrow|day after tomorrow|today|tomorrow|next week|next month|this weekend|in \d{1,3} (?:days?|weeks?|months?))`;
const date = String.raw`(?:${relativeDay}|(?:(?:this|next)\s+)?${weekday}|${absoluteDay})`;
const clock = String.raw`(?:noon|midnight|\d{1,2}:\d{2}(?:\s*[ap]m)?|\d{1,2}\s*[ap]m)`;
const explicitClock = String.raw`(?:at\s+(?:${clock}|\d{1,2})|${clock})`;
const repeat = String.raw`(?:every\s+(?:(?:\d{1,3}|other)\s+)?(?:days?|weeks?|months?|years?|weekdays?|${weekday}(?:(?:,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)${weekday})*))`;
const patterns = [
  String.raw`(?<repeat>${repeat})(?:\s+starting\s+(?<anchor>${date}))?(?:\s+(?<repeatTime>${explicitClock}))?`,
  String.raw`(?<offset>in\s+\d{1,3}\s+(?:minutes?|mins?|hours?|hrs?))`,
  String.raw`(?<date>${date})(?:\s+(?<datedTime>${explicitClock}))?`,
  String.raw`(?<leadingTime>${explicitClock})\s+(?:on\s+)?(?<trailingDate>${date})`,
  String.raw`(?<time>at\s+(?:${clock}|\d{1,2})|\d{1,2}(?::\d{2})?\s*[ap]m|(?:[01]\d|2[0-3]):[0-5]\d)`,
];
const reminderPrefix = /^\s*(?:remind\s+me\s+to\s+|reminder\s*:\s*)/i;
const reminderMarker = String.raw`(?<reminder>remind\s+me|reminder)(?:\s*:\s*|\s+)(?:on\s+)?`;
const suffix = new RegExp(String.raw`\s+(?<phrase>(?:(?<indicator>due(?:\s+date)?|on|by)(?:\s*:\s*|\s+)|${reminderMarker})?(?:${patterns.join("|")}))\s*$`, "i");

const trimTitleTail = (title: string) => title.trim().replace(/[,;]\s*$/, "").trim();
const pad = (value: number) => String(value).padStart(2, "0");
const dayKey = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
const timeKey = (value: Date) => `${pad(value.getHours())}:${pad(value.getMinutes())}`;
const dayAtNoon = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate(), 12);
const addDays = (value: Date, count: number) => new Date(value.getFullYear(), value.getMonth(), value.getDate() + count, 12);

function addMonths(date: Date, count: number) {
  const end = new Date(date.getFullYear(), date.getMonth() + count + 1, 0, 12);
  end.setDate(Math.min(date.getDate(), end.getDate()));
  return end;
}

function resolveClock(phrase: string) {
  const value = phrase.replace(/^at\s+/, "").trim();
  if (value === "noon") return "12:00";
  if (value === "midnight") return "00:00";
  const parts = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/.exec(value);
  if (!parts) return null;
  const [, hourText, minuteText = "00", period] = parts;
  const hour = Number(hourText), minute = Number(minuteText);
  if (minute > 59 || hour > (period ? 12 : 23) || (period && hour === 0)) return null;
  return `${pad(period ? hour % 12 + (period === "pm" ? 12 : 0) : hour)}:${pad(minute)}`;
}

function absoluteDate(year: number, monthIndex: number, day: number) {
  const result = new Date(year, monthIndex, day, 12);
  return result.getMonth() === monthIndex && result.getDate() === day ? result : null;
}

function resolveDay(phrase: string, today: Date): Date | null {
  if (phrase === "today") return today;
  if (phrase === "tomorrow") return addDays(today, 1);
  if (phrase.endsWith("day after tomorrow")) return addDays(today, 2);
  if (phrase === "next week") return addDays(today, 7);
  if (phrase === "next month") return addMonths(today, 1);
  if (phrase === "this weekend") return today.getDay() === 0 ? today : addDays(today, 6 - today.getDay());
  const offset = /^in (\d+) (day|week|month)s?$/.exec(phrase);
  if (offset) return offset[2] === "month" ? addMonths(today, Number(offset[1])) : addDays(today, Number(offset[1]) * (offset[2] === "week" ? 7 : 1));

  const week = new RegExp(String.raw`^(?:(this|next)\s+)?(${weekday})$`).exec(phrase);
  if (week) {
    const day = weekdays.findIndex((name) => name.startsWith(week[2]));
    const daysAway = (day - today.getDay() + 7) % 7;
    return addDays(today, daysAway || (week[1] === "this" ? 0 : 7));
  }

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(phrase);
  if (iso) return absoluteDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const fields = phrase.replace(/,/g, " ").split(/\s+/);
  const [monthName, number, explicitYear] = /^\d/.test(fields[0]) ? [fields[1], fields[0], fields[2]] : fields;
  const index = months.findIndex((name) => name.startsWith(monthName));
  if (index < 0) return null;
  const day = Number.parseInt(number, 10);
  if (explicitYear) return absoluteDate(Number(explicitYear), index, day);
  // Without a year, use the next occurrence and allow leap-day input.
  for (let year = today.getFullYear(); year <= today.getFullYear() + 8; year++) {
    const candidate = absoluteDate(year, index, day);
    if (candidate && candidate >= today) return candidate;
  }
  return null;
}

function resolveRepeat(phrase: string): TaskRecurrence | null {
  const match = /^every\s+(?:(\d{1,3}|other)\s+)?(.+)$/.exec(phrase);
  if (!match) return null;
  const interval = match[1] === "other" ? 2 : Number(match[1] || 1);
  if (!interval || interval > 365) return null;
  const unit = match[2].replace(/s$/, "");
  const frequencies = { day: "daily", week: "weekly", month: "monthly", year: "yearly" } as const;
  if (unit in frequencies) return { frequency: frequencies[unit as keyof typeof frequencies], interval };
  const days = unit === "weekday" ? [1, 2, 3, 4, 5] : unit.split(/(?:,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)/).map((value) => weekdays.findIndex((day) => day.startsWith(value)));
  return { frequency: "weekly", interval, weekdays: [...new Set(days)].sort() };
}

// Date phrases are captured only at the end, so a title can mention a date in
// prose. The caller can dismiss the suggestion and save the full original title.
export function parseNaturalTaskSchedule(title: string, now = new Date(), defaultDay?: string): ScheduleMatch | null {
  const prefix = reminderPrefix.exec(title);
  const text = prefix ? title.slice(prefix[0].length) : title;
  const found = suffix.exec(text);
  if (!found?.groups || found.index === 0) return null;
  const cleaned = trimTitleTail(text.slice(0, found.index));
  if (!cleaned) return null;
  const { phrase, indicator, reminder, repeat, anchor, repeatTime, offset, date, datedTime, leadingTime, trailingDate, time: clock } = found.groups;
  const marker = indicator?.toLowerCase();
  const kind = prefix || reminder ? "reminder" : marker?.startsWith("due") || marker === "by" ? "deadline" : "schedule";
  const today = dayAtNoon(now);
  let day = today, time: string | null = null;
  let recurrence: TaskRecurrence | null = null;

  if (offset) {
    const amount = Number(offset.match(/\d+/)?.[0]);
    if (!amount) return null;
    const shifted = new Date(now.getTime() + amount * (/(?:hours?|hrs?)$/i.test(offset) ? 60 : 1) * 60000);
    day = shifted;
    time = timeKey(shifted);
  } else {
    const datePhrase = anchor || date || trailingDate;
    const timePhrase = repeatTime || datedTime || leadingTime || clock;
    if (datePhrase) {
      const resolved = resolveDay(datePhrase.toLowerCase(), today);
      if (!resolved) return null;
      day = resolved;
    }
    if (timePhrase) {
      time = resolveClock(timePhrase.toLowerCase());
      if (!time) return null;
      if (!datePhrase) {
        const selectedDay = defaultDay && resolveDay(defaultDay, today);
        if (selectedDay) day = selectedDay;
        else if (time < timeKey(now)) day = addDays(today, 1);
      }
    }
    if (repeat) {
      recurrence = resolveRepeat(repeat.toLowerCase());
      if (!recurrence) return null;
      const repeatDays = recurrence.weekdays;
      if (repeatDays?.length) {
        const offset = Math.min(...repeatDays.map((weekday) => (weekday - day.getDay() + 7) % 7));
        day = addDays(day, offset);
      }
    }
  }

  if (kind === "reminder" && (!time || recurrence)) return null;
  return { title: cleaned, phrase, day: dayKey(day), time, kind, recurrence };
}

type TaskTitleOptions = {
  now?: Date;
  defaultDay?: string;
  areas?: readonly TaskArea[];
  priorities?: readonly string[];
};
type TaskTitleMatch = Partial<Record<ScheduleMatch["kind"], ScheduleMatch>> & {
  title: string;
  area?: TaskArea;
  priority?: string;
};

const areaNameKey = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();

function areaSuffix(title: string, areas: readonly TaskArea[]) {
  const markers = [...title.matchAll(/(?:\s+|[,;]\s*)(?:(in)\s+|area(?:\s*:\s*|\s+))/gi)];
  for (const marker of markers.reverse()) {
    const suffix = title.slice(marker.index + marker[0].length).trim();
    const areaName = marker[1] ? /^(.+?)\s+area$/i.exec(suffix)?.[1] : suffix;
    if (!areaName) continue;
    const name = areaNameKey(areaName);
    const area = areas.find((entry) => !entry.disabled && areaNameKey(entry.name) === name);
    const cleaned = trimTitleTail(title.slice(0, marker.index));
    if (area && cleaned) return { area, title: cleaned };
  }
  return null;
}

const prioritySuffix = /(?:\s+|[,;]\s*)(?:(high|medium|low)\s+priority|priority(?:\s*:\s*|\s+)(high|medium|low))\s*$/i;
const standardPriorities = ["High", "Medium", "Low"];

// Read trailing clauses individually so each recognized field can be set together.
export function parseNaturalTaskTitle(title: string, {
  now = new Date(), defaultDay, areas = [], priorities = standardPriorities,
}: TaskTitleOptions = {}): TaskTitleMatch | null {
  const result: TaskTitleMatch = { title };
  while (true) {
    const priorityMatch = result.priority ? null : prioritySuffix.exec(result.title);
    if (priorityMatch) {
      const level = (priorityMatch[1] || priorityMatch[2]).toLowerCase();
      const priority = priorities.find((entry) => entry.toLowerCase() === level);
      const cleaned = trimTitleTail(result.title.slice(0, priorityMatch.index));
      if (priority && cleaned) {
        result.priority = priority;
        result.title = cleaned;
        continue;
      }
    }
    const area = result.area ? null : areaSuffix(result.title, areas);
    if (area) {
      result.area = area.area;
      result.title = area.title;
      continue;
    }
    const timing = parseNaturalTaskSchedule(result.title, now, defaultDay);
    if (!timing || result[timing.kind]) break;
    result[timing.kind] = timing;
    result.title = timing.title;
  }
  return result.title === title ? null : result;
}
