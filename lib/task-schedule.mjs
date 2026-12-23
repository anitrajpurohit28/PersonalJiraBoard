import { validCalendarDay } from "./task-recurrence.mjs";

export const scheduleKeys = ["scheduledFor", "scheduledTime", "durationMinutes"];
export const defaultTaskDurationMinutes = 30;
const invalid = (message) => Object.assign(new Error(message), { status: 400 });

/** @typedef {{ scheduledFor: string | null, scheduledTime: string | null, durationMinutes: number | null }} TaskSchedule */
/** @param {Partial<TaskSchedule>} input @param {TaskSchedule} previous @returns {TaskSchedule} */
export function readTaskSchedule(input, previous = { scheduledFor: null, scheduledTime: null, durationMinutes: defaultTaskDurationMinutes }) {
  const { scheduledFor = previous.scheduledFor, scheduledTime = previous.scheduledTime, durationMinutes = previous.durationMinutes } = input;
  if (scheduledFor !== null && !validCalendarDay(scheduledFor)) throw invalid("Choose a valid day for this task.");
  if (scheduledTime !== null && (typeof scheduledTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduledTime))) {
    throw invalid("Enter a valid start time.");
  }
  if (durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)) {
    throw invalid("Enter a duration between 1 and 1,440 minutes.");
  }
  return { scheduledFor, scheduledTime, durationMinutes };
}
