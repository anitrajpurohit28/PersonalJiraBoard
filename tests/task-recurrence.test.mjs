import { test } from "node:test";
import assert from "node:assert/strict";
import { firstRecurrenceDay, nextRecurrenceDate, nextUnexcludedRecurrenceDate, readTaskRecurrence, shiftCalendarDay, validCalendarDay } from "../lib/task-recurrence.mjs";
import { readTaskSchedule } from "../lib/task-schedule.mjs";

test("repeating tasks skip missed occurrences and keep the original monthly anchor", () => {
  const monthly = { frequency: "monthly", interval: 1 };
  assert.equal(nextRecurrenceDate(monthly, "2027-01-31", "2027-01-31"), "2027-02-28");
  assert.equal(nextRecurrenceDate(monthly, "2027-01-31", "2027-02-28"), "2027-03-31");
  assert.equal(nextRecurrenceDate(monthly, "2027-01-31", "2027-06-01"), "2027-06-30");
  assert.equal(nextRecurrenceDate({ frequency: "yearly", interval: 1 }, "2024-02-29", "2027-03-01"), "2028-02-29");
});

test("skipping a single occurrence advances one step even when the task is overdue", () => {
  const rule = { frequency: "monthly", interval: 1 };
  const anchor = "2027-01-31";
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, "2027-02-28"), "2027-03-31");
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, "2027-03-31"), "2027-04-30");
});

test("recurrence excludes only selected days and stops at an exclusive cutoff", () => {
  const rule = { frequency: "weekly", interval: 1, weekdays: [1, 3, 5] };
  const anchor = "2027-01-04";
  const excluded = ["2027-01-06", "2027-01-11"];
  const end = "2027-01-15";
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, anchor, excluded, end), "2027-01-08");
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, "2027-01-08", excluded, end), "2027-01-13");
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, "2027-01-13", excluded, end), null);
  assert.equal(nextUnexcludedRecurrenceDate(rule, anchor, "2027-01-08", excluded), "2027-01-13");
});

test("repeat rules support multiple weekdays and every other calendar week", () => {
  const weekly = readTaskRecurrence({ frequency: "weekly", interval: 2, weekdays: [3, 1, 1] });
  assert.deepEqual(weekly.weekdays, [1, 3]);
  assert.equal(nextRecurrenceDate(weekly, "2027-01-04", "2027-01-04"), "2027-01-06");
  assert.equal(nextRecurrenceDate(weekly, "2027-01-04", "2027-01-06"), "2027-01-18");
  assert.equal(nextRecurrenceDate(weekly, "2027-01-04", "2027-01-18"), "2027-01-20");
  assert.equal(nextRecurrenceDate({ frequency: "daily", interval: 2 }, "2027-01-04", "2027-01-09"), "2027-01-10");
});

test("an undated recurrence starts on the first matching day", () => {
  assert.equal(firstRecurrenceDay({ frequency: "daily", interval: 1 }, "2027-01-06"), "2027-01-06");
  assert.equal(firstRecurrenceDay({ frequency: "weekly", interval: 1, weekdays: [1, 5] }, "2027-01-06"), "2027-01-08");
  assert.equal(firstRecurrenceDay({ frequency: "weekly", interval: 2, weekdays: [3] }, "2027-01-06"), "2027-01-06");
});

test("schedule fields validate and clear independently, and a new task defaults to 30 minutes", () => {
  const previous = readTaskSchedule({ scheduledFor: "2028-02-29", scheduledTime: "09:30", durationMinutes: 50 });
  assert.equal(validCalendarDay("2027-02-29"), false);
  assert.equal(shiftCalendarDay(previous.scheduledFor, 1), "2028-03-01");
  assert.deepEqual(readTaskSchedule({ scheduledFor: "2028-03-04" }, previous), { ...previous, scheduledFor: "2028-03-04" });
  assert.deepEqual(readTaskSchedule({ scheduledFor: null }, previous), { ...previous, scheduledFor: null });
  assert.deepEqual(readTaskSchedule({ scheduledTime: null }, previous), { ...previous, scheduledTime: null });
  assert.deepEqual(readTaskSchedule({ durationMinutes: null }, previous), { ...previous, durationMinutes: null });
  assert.deepEqual(readTaskSchedule({}), { scheduledFor: null, scheduledTime: null, durationMinutes: 30 });
  assert.deepEqual(readTaskSchedule({ scheduledTime: "10:00" }, { ...previous, durationMinutes: null }),
    { ...previous, scheduledTime: "10:00", durationMinutes: null });
  assert.throws(() => readTaskSchedule({ scheduledFor: "2027-02-29" }), /valid day/);
  assert.throws(() => readTaskSchedule({ scheduledTime: "24:00" }, previous), /valid start time/);
  assert.throws(() => readTaskSchedule({ durationMinutes: 0 }), /duration/);
  assert.throws(() => readTaskRecurrence({ frequency: "monthly", interval: 0 }), /repeat interval/);
});
