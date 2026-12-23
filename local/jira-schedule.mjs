import { readTaskSchedule, scheduleKeys } from "../lib/task-schedule.mjs";
import { jiraError, normalizedDate } from "../lib/jira-fields.mjs";

export const SCHEDULE_PROPERTY = "personal-jira-board.schedule";
export const SCHEDULE_FIELD_NAME = "Scheduled start";

export function personalSchedule(value) {
  if (!value || typeof value !== "object" || !scheduleKeys.every((key) => Object.hasOwn(value, key) && value[key] !== undefined)) {
    throw jiraError("A complete task schedule is required.");
  }
  return readTaskSchedule(value);
}

export function scheduledStartField(fields) {
  const matches = (Array.isArray(fields) ? fields : Object.entries(fields || {}).map(([fieldId, field]) => ({ ...field, fieldId })))
    .filter((field) => /^customfield_\d+$/.test(field.fieldId || field.id || field.key) &&
      String(field.name).trim().toLowerCase() === SCHEDULE_FIELD_NAME.toLowerCase() &&
      field.schema?.type === "datetime" && field.schema.custom === "com.atlassian.jira.plugin.system.customfieldtypes:datetime" &&
      (!Array.isArray(field.operations) || field.operations.includes("set")));
  // Two date-time fields can have the same name. Only a unique match is safe.
  return matches.length === 1 ? matches[0].fieldId || matches[0].id || matches[0].key : null;
}

const pad = (value) => String(value).padStart(2, "0");

export function jiraScheduledStart({ scheduledFor, scheduledTime }) {
  if (!scheduledFor || !scheduledTime) return null;
  const date = new Date(`${scheduledFor}T${scheduledTime}:00`);
  // A skipped local time when daylight-saving starts has no equivalent instant.
  if (!Number.isFinite(date.valueOf()) || pad(date.getHours()) + ":" + pad(date.getMinutes()) !== scheduledTime) return undefined;
  const offset = -date.getTimezoneOffset(), absolute = Math.abs(offset);
  return `${scheduledFor}T${scheduledTime}:00.000${offset < 0 ? "-" : "+"}${pad(Math.floor(absolute / 60))}${pad(absolute % 60)}`;
}

export function scheduleProperty(schedule, updatedAt) {
  return { key: SCHEDULE_PROPERTY, value: { ...schedule, updatedAt } };
}

export function jiraIssueSchedule(issue) {
  const property = Array.isArray(issue.properties)
    ? issue.properties.find((entry) => entry?.key === SCHEDULE_PROPERTY)?.value
    : issue.properties?.[SCHEDULE_PROPERTY];
  if (!property) return {};
  try {
    return { schedule: personalSchedule(property), scheduleUpdatedAt: normalizedDate(property.updatedAt) };
  } catch {
    // Ignore a malformed property from a previous app rather than losing the issue.
    return {};
  }
}
