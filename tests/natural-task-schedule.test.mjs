import assert from "node:assert/strict";
import test from "node:test";
import { parseNaturalTaskSchedule, parseNaturalTaskTitle } from "../lib/natural-task-schedule.ts";

const now = new Date(2026, 11, 22, 17, 30); // Tuesday, local time in every test environment.
function parse(title) {
  const found = parseNaturalTaskSchedule(title, now);
  return found && [found.title, found.day, found.time, found.kind, found.recurrence];
}

test("natural task schedules parse dates and wall-clock times in the device timezone", () => {
  assert.deepEqual(parse("Call Sam tomorrow at 4pm"), ["Call Sam", "2026-12-23", "16:00", "schedule", null]);
  assert.deepEqual(parse("Send weekly report next Friday at noon"), ["Send weekly report", "2026-12-25", "12:00", "schedule", null]);
  assert.deepEqual(parse("Wrap up in 8 hours"), ["Wrap up", "2026-12-23", "01:30", "schedule", null]);
  assert.deepEqual(parse("Call Mum at 10am tomorrow"), ["Call Mum", "2026-12-23", "10:00", "schedule", null]);
  const slot = parseNaturalTaskSchedule("Call Alex at 9 AM", now, "2027-02-03");
  assert.deepEqual([slot.day, slot.time], ["2027-02-03", "09:00"]);
  assert.deepEqual(parse("Call Alex at 9 AM"), ["Call Alex", "2026-12-23", "09:00", "schedule", null]);
  assert.deepEqual(parse("Confirm invoice due Feb 1"), ["Confirm invoice", "2027-02-01", null, "deadline", null]);
  assert.deepEqual(parse("Book tickets on 25th May, 2027"), ["Book tickets", "2027-05-25", null, "schedule", null]);
  assert.deepEqual(parse("Submit by 2028-02-29"), ["Submit", "2028-02-29", null, "deadline", null]);
  assert.deepEqual(parse("Check status in 30 mins"), ["Check status", "2026-12-22", "18:00", "schedule", null]);
});

test("natural task schedules recognize recurring days and intervals", () => {
  assert.deepEqual(parse("Submit summary every other Monday and Friday at 13:00"),
    ["Submit summary", "2026-12-25", "13:00", "schedule", { frequency: "weekly", interval: 2, weekdays: [1, 5] }]);
  assert.deepEqual(parse("Take medication every weekday at 08:00"),
    ["Take medication", "2026-12-23", "08:00", "schedule", { frequency: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] }]);
  assert.deepEqual(parse("Review budget every month starting tomorrow"),
    ["Review budget", "2026-12-23", null, "schedule", { frequency: "monthly", interval: 1 }]);
});

test("explicit typed reminders capture their own instant without creating a schedule", () => {
  assert.deepEqual(parse("Call Sam remind me tomorrow at 4pm"), ["Call Sam", "2026-12-23", "16:00", "reminder", null]);
  assert.deepEqual(parse("Take a break, remind me in 25 minutes"), ["Take a break", "2026-12-22", "17:55", "reminder", null]);
  assert.deepEqual(parse("Water plants REMIND ME at noon"), ["Water plants", "2026-12-23", "12:00", "reminder", null]);
  assert.deepEqual(parse("Call Sam reminder tomorrow at 4pm"), ["Call Sam", "2026-12-23", "16:00", "reminder", null]);
  assert.deepEqual(parse("Call Sam, reminder: on Friday at noon"), ["Call Sam", "2026-12-25", "12:00", "reminder", null]);
  assert.deepEqual(parse("Remind me to water the plants at noon"), ["water the plants", "2026-12-23", "12:00", "reminder", null]);
  assert.deepEqual(parse("Reminder: Take a break in 25 minutes"), ["Take a break", "2026-12-22", "17:55", "reminder", null]);
  assert.deepEqual(parse("Review reminder settings tomorrow at 4pm"), ["Review reminder settings", "2026-12-23", "16:00", "schedule", null]);
  const reminder = parseNaturalTaskSchedule("Call Sam tomorrow at 2pm, reminder in 1 hour", now);
  assert.deepEqual(parse(reminder.title), ["Call Sam", "2026-12-23", "14:00", "schedule", null]);
  const deadline = parseNaturalTaskSchedule("Call Sam due Friday, remind me on Thursday at 4pm", now);
  assert.deepEqual(parse(deadline.title), ["Call Sam", "2026-12-25", null, "deadline", null]);
  assert.equal(parse("Call Sam remind me tomorrow"), null);
  assert.equal(parse("Call Sam reminder tomorrow"), null);
  assert.equal(parse("Call Sam remind me every Friday at 4pm"), null);
});

test("natural task schedules leave descriptive, invalid and ambiguous input unchanged", () => {
  for (const title of ["Tomorrow", "Plan tomorrow's release", "Review Friday plans", "Call Sam at 27:30",
    "File taxes Feb 30 at 8am", "Review 2026-02-29", "Write 12/3", "Email in 0 hours", "Review every 0 weeks"]) {
    assert.equal(parse(title), null, title);
  }
});

test("task titles capture reminders, due dates and Areas together in any order", () => {
  const areas = [{ id: "learn", name: "Learn" }, { id: "customer-work", name: "Customer Work" }];
  const first = parseNaturalTaskTitle("test task ABC reminder 9pm today,  due date 9pm tomorrow, area Learn", { now, areas });
  assert.equal(first.title, "test task ABC");
  assert.deepEqual([first.reminder.day, first.reminder.time], ["2026-12-22", "21:00"]);
  assert.deepEqual([first.deadline.day, first.deadline.time], ["2026-12-23", "21:00"]);
  assert.equal(first.area.id, "learn");
  assert.equal(first.schedule, undefined);

  const reordered = parseNaturalTaskTitle("Send paperwork, area: CUSTOMER   work, due date Friday, reminder noon tomorrow", { now, areas });
  assert.equal(reordered.title, "Send paperwork");
  assert.equal(reordered.area.id, "customer-work");
  assert.equal(reordered.deadline.day, "2026-12-25");
  assert.equal(reordered.reminder.time, "12:00");
});

test("task titles preserve regular recurrence and leave unavailable Areas in the text", () => {
  const areas = [{ id: "disabled", name: "Archive", disabled: true }, { id: "learn", name: "Learn" }];
  const match = parseNaturalTaskTitle("Read updates every Monday, Wednesday at 4pm, area Learn", { now, areas });
  assert.equal(match.title, "Read updates");
  assert.deepEqual(match.schedule.recurrence, { frequency: "weekly", interval: 1, weekdays: [1, 3] });
  assert.equal(match.area.id, "learn");
  assert.equal(parseNaturalTaskTitle("Review work area Unknown", { now, areas }), null);
  assert.equal(parseNaturalTaskTitle("Review work, area Archive", { now, areas }), null);
});

test("task titles assign an Area and priority from the same phrase", () => {
  const areas = [{ id: "learn", name: "Learn" }, { id: "customer-work", name: "Customer Work" }];
  const task = parseNaturalTaskTitle("test task2 in learn area high priority", { now, areas });
  assert.equal(task.title, "test task2");
  assert.equal(task.priority, "High");
  assert.equal(task.area.id, "learn");

  const combined = parseNaturalTaskTitle("Send form, priority: medium, in Customer Work area, reminder tomorrow at 9am", { now, areas });
  assert.equal(combined.title, "Send form");
  assert.equal(combined.priority, "Medium");
  assert.equal(combined.area.id, "customer-work");
  assert.deepEqual([combined.reminder.day, combined.reminder.time], ["2026-12-23", "09:00"]);

  assert.equal(parseNaturalTaskTitle("Send form low priority", { now, priorities: ["Medium", "High"] }), null);
  assert.equal(parseNaturalTaskTitle("Talk about high priority projects", { now, areas }), null);
});
