import assert from "node:assert/strict";
import test from "node:test";
import { calendarItems, calendarRange, moveCalendar, timeBlocks } from "../lib/task-calendar.ts";

test("month grid has complete Monday-first weeks and navigates through year boundaries", () => {
  const february = calendarRange("2027-02-12", "month");
  assert.equal(february.days.length, 28);
  assert.equal(february.from, "2027-02-01");
  assert.equal(february.to, "2027-03-01");
  const january = calendarRange(moveCalendar("2026-12-31", "month", 1), "month");
  assert.equal(january.from, "2026-12-28");
  assert.equal(january.to, "2027-02-01");
  assert.equal(january.days.at(-1), "2027-01-31");
  assert.deepEqual(calendarRange("2027-02-14", "week").days.slice(0, 2), ["2027-02-08", "2027-02-09"]);
  assert.deepEqual(calendarRange("2027-02-27", "three-days").days, ["2027-02-27", "2027-02-28", "2027-03-01"]);
});

test("a calendar shows planned dates, deadlines and Google events without reminder entries", () => {
  const days = calendarRange("2027-01-11", "three-days").days;
  const local = (date, time) => new Date(date + "T" + time).toISOString();
  const items = calendarItems([
    { id: 1, title: "Timed task", scheduledFor: days[0], scheduledTime: "09:30", durationMinutes: 90, dueDate: days[1], notifyAt: local(days[0], "10:00") },
    { id: 2, title: "Same day", scheduledFor: days[0], dueDate: days[0] },
    { id: 3, title: "Reminder", notifyAt: local(days[1], "15:30") },
    { id: 4, title: "Archived", archived: true, dueDate: days[2] },
  ], [
    { id: "conference", title: "Conference", start: days[0], end: days[2], allDay: true },
    { id: "late-start", title: "Night event", start: local(days[0], "22:00"), end: local(days[1], "00:00"), allDay: false },
    { id: "crosses-midnight", title: "Overnight", start: local(days[1], "23:30"), end: local(days[2], "02:00"), allDay: false },
  ], days);
  assert.deepEqual(items.get(days[0]).map((item) => [item.title, item.kind, item.startMinute, item.endMinute, item.due]), [
    ["Conference", "event", null, null, undefined],
    ["Same day", "plan", null, null, true],
    ["Timed task", "plan", 570, 660, false],
    ["Night event", "event", 1320, 1440, undefined],
  ]);
  assert.deepEqual(items.get(days[1]).map((item) => item.kind), ["event", "deadline", "event"]);
  assert.deepEqual(items.get(days[2]).map((item) => [item.title, item.startMinute, item.endMinute]), [["Overnight", 0, 120]]);
});

test("overlapping timed entries have separate lanes that can be reclaimed", () => {
  const timed = (startMinute, endMinute) => ({ startMinute, endMinute });
  const blocks = timeBlocks([timed(480, 610), timed(495, 520), timed(530, 560), timed(620, 660)]);
  assert.deepEqual(blocks.map(({ lane, lanes }) => [lane, lanes]), [[0, 2], [1, 2], [1, 2], [0, 1]]);
});

test("calendar shows future monthly repeats while preserving the original day-of-month anchor", () => {
  const days = calendarRange("2027-04-12", "month").days;
  const items = calendarItems([
    { id: 1, title: "Month end", scheduledFor: "2027-02-28", scheduledTime: "08:00",
      recurrence: { frequency: "monthly", interval: 1 }, recurrenceAnchor: "2027-01-31" },
  ], [], days);
  assert.deepEqual([...items].flatMap(([day, rows]) => rows.map(({ kind, startMinute }) => [day, kind, startMinute])),
    [["2027-03-31", "repeat", 480], ["2027-04-30", "repeat", 480]]);
});

test("an overnight task carries its scheduled duration into the following day", () => {
  const days = calendarRange("2027-04-12", "three-days").days;
  const tasks = [
    { id: 1, title: "Night shift", scheduledFor: days[0], scheduledTime: "23:45", durationMinutes: 45 },
    { id: 2, title: "Finished", scheduledFor: days[1], archived: true },
  ];
  const items = calendarItems(tasks, [], days);
  assert.deepEqual(items.get(days[0]).map(({ startMinute, endMinute }) => [startMinute, endMinute]), [[1425, 1440]]);
  assert.deepEqual(items.get(days[1]).map(({ startMinute, endMinute }) => [startMinute, endMinute]), [[0, 30]]);
  assert.deepEqual(calendarItems(tasks, [], days, true).get(days[1]).map(({ title }) => title), ["Finished", "Night shift"]);
});

test("Today's hourly timeline stays on the current day and keeps all-day events separate", () => {
  const day = "2026-12-31";
  const { from, to, days } = calendarRange(day, "today");
  assert.deepEqual({ from, to, days }, { from: day, to: "2027-01-01", days: [day] });
  assert.equal(moveCalendar(day, "today", 1), day);
  assert.equal(moveCalendar(day, "today", -1), day);

  const tasks = [
    { id: 1, title: "Yesterday", scheduledFor: "2026-12-30" },
    { id: 2, title: "Today", scheduledFor: day, scheduledTime: "09:30" },
    { id: 3, title: "Tomorrow", dueDate: to },
  ];
  const events = [
    { id: "spanning", title: "Holiday", start: "2026-12-30", end: to, allDay: true },
    { id: "tomorrow", title: "Next day event", start: to, end: "2027-01-02", allDay: true },
  ];
  const items = calendarItems(tasks, events, days);
  assert.deepEqual([...items.keys()], days);
  assert.deepEqual(items.get(day).filter(({ startMinute }) => startMinute === null).map(({ title }) => title), ["Holiday"]);
  assert.deepEqual(timeBlocks(items.get(day)).map(({ item, from, to }) => [item.title, from, to]), [["Today", 570, 600]]);
});

test("repeating tasks without a scheduled date appear as all-day on their current and future occurrences", () => {
  const days = calendarRange("2027-03-01", "month").days;
  const items = calendarItems([
    { id: 1, title: "All-day month end", scheduledTime: "08:00", durationMinutes: 45,
      recurrence: { frequency: "monthly", interval: 1 }, recurrenceAnchor: "2027-01-31", recurrenceCurrent: "2027-02-28" },
    { id: 2, title: "All-day daily", recurrence: { frequency: "daily", interval: 2 }, recurrenceAnchor: "2027-04-03" },
  ], [], days);
  assert.deepEqual([...items].flatMap(([day, rows]) => rows.map(({ title, kind, startMinute, endMinute }) => [day, title, kind, startMinute, endMinute])), [
    ["2027-03-31", "All-day month end", "repeat", null, null],
    ["2027-04-03", "All-day daily", "plan", null, null],
  ]);
  const today = calendarItems([
    { id: 1, title: "All-day month end", scheduledTime: "08:00", durationMinutes: 45,
      recurrence: { frequency: "monthly", interval: 1 }, recurrenceAnchor: "2027-01-31", recurrenceCurrent: "2027-02-28" },
  ], [], ["2027-02-28"]);
  assert.deepEqual(today.get("2027-02-28").map(({ kind, startMinute, endMinute }) => [kind, startMinute, endMinute]), [["plan", null, null]]);
});

test("recurring entries retain their selected date across overnight continuations and hide only excluded occurrences", () => {
  const days = ["2027-04-12", "2027-04-13", "2027-04-14", "2027-04-15", "2027-04-16", "2027-04-17"];
  const tasks = [{
    id: 1, title: "Nightly review", scheduledFor: days[0], scheduledTime: "23:45", durationMinutes: 45,
    recurrence: { frequency: "daily", interval: 1 }, recurrenceAnchor: days[0],
    recurrenceExcludedDates: [days[1]], recurrenceEnd: days[4],
  }, {
    id: 2, title: "Earlier completed review", archived: true, recurrenceCurrent: days[1],
  }];
  const items = calendarItems(tasks, [], days, true);
  assert.deepEqual([...items].map(([day, entries]) => [day, entries.map(({ title, occurrenceDay, startMinute }) => [title, occurrenceDay, startMinute])]), [
    [days[0], [["Nightly review", days[0], 1425]]],
    [days[1], [["Earlier completed review", undefined, null], ["Nightly review", days[0], 0]]],
    [days[2], [["Nightly review", days[2], 1425]]],
    [days[3], [["Nightly review", days[2], 0], ["Nightly review", days[3], 1425]]],
    [days[4], [["Nightly review", days[3], 0]]],
    [days[5], []],
  ]);
});
