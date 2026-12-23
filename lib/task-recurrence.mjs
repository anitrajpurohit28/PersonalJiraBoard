/** @typedef {{ frequency: "daily" | "weekly" | "monthly" | "yearly", interval: number, weekdays?: number[] }} TaskRecurrence */

const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const dayMs = 86400000;

export function validCalendarDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === value;
}

/** @param {unknown} value @returns {TaskRecurrence | null} */
export function readTaskRecurrence(value) {
  if (value === null) return null;
  const rule = /** @type {Partial<TaskRecurrence>} */ (value);
  if (!rule || !["daily", "weekly", "monthly", "yearly"].includes(rule.frequency || "") ||
      typeof rule.interval !== "number" || !Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 365) {
    throw invalid("Choose a valid repeat interval between 1 and 365.");
  }
  const { frequency, interval, weekdays } = /** @type {TaskRecurrence} */ (rule);
  if (weekdays === undefined) return { frequency, interval };
  if (frequency !== "weekly" || !Array.isArray(weekdays) || !weekdays.length || weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw invalid("Choose valid days of the week.");
  }
  return { frequency, interval, weekdays: [...new Set(weekdays)].sort((a, b) => a - b) };
}

function dayString(number) {
  const date = new Date(number);
  return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
}

/** @param {TaskRecurrence} rule */
export function nextRecurrenceDate(rule, anchorDay, afterDay) {
  if (!validCalendarDay(anchorDay) || !validCalendarDay(afterDay)) return null;
  const start = Date.parse(anchorDay), after = Date.parse(afterDay);
  if (after < start) return anchorDay;
  if (rule.frequency === "daily" || (rule.frequency === "weekly" && !rule.weekdays)) {
    const step = rule.interval * (rule.frequency === "weekly" ? 7 : 1) * dayMs;
    return dayString(start + Math.max(1, Math.floor((after - start) / step) + 1) * step);
  }
  if (rule.frequency === "weekly") {
    const startWeek = start - ((new Date(start).getUTCDay() + 6) % 7) * dayMs;
    const afterWeek = Math.floor((after - startWeek) / (7 * dayMs));
    const step = rule.interval * 7 * dayMs;
    const week = startWeek + Math.max(0, Math.floor(afterWeek / rule.interval)) * step;
    for (const weekStart of [week, week + step]) {
      for (const offset of (rule.weekdays || []).map((day) => (day + 6) % 7).sort((a, b) => a - b)) {
        const day = weekStart + offset * dayMs;
        if (day > after && day > start) return dayString(day);
      }
    }
    return null;
  }
  const months = rule.interval * (rule.frequency === "yearly" ? 12 : 1);
  const startDate = new Date(start), afterDate = new Date(after);
  const delta = (afterDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12 + afterDate.getUTCMonth() - startDate.getUTCMonth();
  const period = Math.max(1, Math.floor(delta / months));
  for (const count of [period, period + 1]) {
    const target = new Date(start);
    target.setUTCDate(1);
    target.setUTCMonth(target.getUTCMonth() + count * months + 1, 0);
    target.setUTCDate(Math.min(startDate.getUTCDate(), target.getUTCDate()));
    if (target.valueOf() > after) return dayString(target.valueOf());
  }
  return null;
}

export function localCalendarDay(date = new Date()) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

/** @param {TaskRecurrence} rule */
export function firstRecurrenceDay(rule, today = localCalendarDay()) {
  if (!rule.weekdays?.length) return today;
  const currentDay = new Date(today + "T00:00:00Z").getUTCDay();
  return shiftCalendarDay(today, Math.min(...rule.weekdays.map((weekday) => (weekday - currentDay + 7) % 7)));
}

export function shiftCalendarDay(day, difference) {
  return validCalendarDay(day) ? dayString(Date.parse(day) + difference * dayMs) : null;
}

/** @param {string | null | undefined} serialized @returns {string[]} */
export function readRecurrenceExcludedDates(serialized) {
  if (!serialized) return [];
  const dates = JSON.parse(serialized);
  if (!Array.isArray(dates) || dates.some((day) => !validCalendarDay(day))) {
    throw new Error("Saved recurrence exclusions are invalid.");
  }
  return dates;
}

/**
 * @param {TaskRecurrence} rule
 * @param {string} anchor
 * @param {string} after
 * @param {readonly string[]} excludedDays
 * @param {string | null} end
 */
export function nextUnexcludedRecurrenceDate(rule, anchor, after, excludedDays = [], end = null) {
  const excluded = new Set(excludedDays);
  for (let day = nextRecurrenceDate(rule, anchor, after); day && (!end || day < end); day = nextRecurrenceDate(rule, anchor, day)) {
    if (!excluded.has(day)) return day;
  }
  return null;
}
