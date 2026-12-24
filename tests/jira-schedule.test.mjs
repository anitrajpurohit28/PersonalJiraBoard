import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { JiraConnection } from "../local/jira-connection.mjs";
import { SCHEDULE_PROPERTY, jiraScheduledStart } from "../local/jira-schedule.mjs";
import { BOARD_UNDO_MS } from "../lib/board-undo.mjs";
import { jiraFixture } from "./jira-fixture.mjs";

const connection = (fixture) => new JiraConnection({ workspace: fixture.makeWorkspace(), createClient: fixture.makeClient, loadToken: async () => ({ token: "test", source: "fixture" }), autoSync: false });
const scheduled = { scheduledFor: "2027-05-13", scheduledTime: "09:45", durationMinutes: 45 };
const moved = { scheduledFor: "2027-05-13", scheduledTime: "11:30", durationMinutes: 60 };
const allDay = { scheduledFor: "2027-05-14", scheduledTime: null, durationMinutes: null };
const clear = { scheduledFor: null, scheduledTime: null, durationMinutes: null };
const localTask = (summary, extra = {}) => ({ requestId: randomUUID(), fields: { summary }, ...extra });

function remoteSchedule(issue) {
  const { updatedAt, ...schedule } = issue.properties[SCHEDULE_PROPERTY];
  assert.ok(Number.isFinite(Date.parse(updatedAt)));
  return schedule;
}

test("fresh local drafts survive No, restart, and Yes with dates, times, durations and child schedules intact", async () => {
  const fixture = jiraFixture();
  fixture.state.scheduleField = true;
  const original = connection(fixture);
  await original.changeLocalMode({ action: "enable" });
  const child = localTask("Child block", { schedule: allDay });
  // The parent may predate schedule support, so use consent backfill for it.
  const parent = await original.command("create", localTask("Time block", { subtasks: [child] }));
  const backfill = [{ key: parent.key, schedule: scheduled }];
  await original.changeLocalMode({ action: "leave", sync: false, schedules: backfill });
  await assert.rejects(() => original.command("issues", { refresh: true, schedules: backfill }), /approve/i);
  assert.equal(fixture.calls.length, 0);
  assert.equal(original.workspace.viewIssue(parent.key).schedule, undefined);

  const restored = connection(fixture);
  assert.equal((await restored.status()).syncMode, "held");
  await restored.changeLocalMode({ action: "resume", sync: true, schedules: backfill });
  assert.equal(fixture.calls.length, 0);
  assert.deepEqual(restored.workspace.viewIssue(parent.key).schedule, scheduled);

  const replay = connection(fixture);
  await replay.tick();
  const uploaded = fixture.issues.get(replay.workspace.resolve(parent.key));
  const uploadedChild = fixture.issues.get(replay.workspace.resolve("local:" + child.requestId));
  assert.equal(uploaded.fields.summary, "Time block");
  assert.equal(uploadedChild.fields.parent.key, uploaded.key);
  assert.deepEqual(remoteSchedule(uploaded), scheduled);
  assert.deepEqual(remoteSchedule(uploadedChild), allDay);
  assert.equal(uploaded.fields.customfield_124, jiraScheduledStart(scheduled));
  assert.equal(uploadedChild.fields.customfield_124, undefined);
  assert.equal(replay.publicStatus().queue.pending, 0);

  await replay.command("issues", { refresh: true, schedules: backfill });
  assert.equal(fixture.calls.filter((call) => call.method === "POST" && call.path === "/rest/api/3/issue").length, 2);
  const imported = await fixture.makeClient().initialise();
  assert.deepEqual((await imported.snapshot()).issues.find(({ key }) => key === uploaded.key).schedule, scheduled);
  assert.deepEqual((await imported.issue(uploadedChild.key)).schedule, allDay);
});

test("schedule updates, an unknown acceptance and explicit clearing replay safely without a Jira date-time field", async () => {
  const fixture = jiraFixture();
  const broker = connection(fixture);
  await broker.tick();
  const previous = fixture.issues.get("KAN-1").fields.duedate = "2027-05-30";
  const before = fixture.calls.length;
  await broker.changeLocalMode({ action: "enable" });
  await broker.command("schedule", { key: "KAN-1", schedule: scheduled });
  await broker.command("update", { key: "KAN-1", schedule: moved, fields: { summary: "Combined edit" } });
  assert.equal(fixture.calls.length, before);
  const changes = await broker.command("issues");
  assert.deepEqual(changes.issues.find(({ key }) => key === "KAN-1").schedule, moved);
  await broker.changeLocalMode({ action: "leave", sync: true, schedules: [{ key: "KAN-1", schedule: allDay }] });
  fixture.afterFaults.set(`PUT /rest/api/3/issue/KAN-1/properties/${SCHEDULE_PROPERTY}`, true);
  assert.equal(await broker.tick(), false);
  assert.equal(broker.publicStatus().queue.entries[0].status, "pending");
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), scheduled);
  await broker.tick();
  assert.equal(broker.publicStatus().queue.pending, 0);
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), moved);
  assert.equal(fixture.issues.get("KAN-1").fields.summary, "Combined edit");
  assert.equal(fixture.issues.get("KAN-1").fields.duedate, previous);

  await broker.command("schedule", { key: "KAN-1", schedule: clear });
  await broker.tick();
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), clear);
  assert.deepEqual(broker.workspace.viewIssue("KAN-1").schedule, clear);
});

test("clearing a schedule field keeps independent values in Jira and clears the displayed start", async () => {
  const fixture = jiraFixture();
  fixture.state.scheduleField = true;
  const broker = connection(fixture);
  await broker.tick();

  for (const detached of [{ ...scheduled, scheduledFor: null }, { ...scheduled, scheduledTime: null }]) {
    await broker.command("schedule", { key: "KAN-1", schedule: scheduled });
    await broker.tick();
    assert.equal(fixture.issues.get("KAN-1").fields.customfield_124, jiraScheduledStart(scheduled));
    await broker.command("schedule", { key: "KAN-1", schedule: detached });
    await broker.tick();
    const issue = fixture.issues.get("KAN-1");
    assert.equal(issue.fields.customfield_124, null);
    assert.deepEqual(remoteSchedule(issue), detached);
    assert.deepEqual((await (await fixture.makeClient().initialise()).issue("KAN-1")).schedule, detached);
  }
});

test("undo restores a legacy schedule locally and pending backfill skips an existing cloud schedule", async () => {
  const fixture = jiraFixture();
  fixture.state.scheduleField = true;
  const enteredInJira = jiraScheduledStart(moved);
  fixture.issues.get("KAN-1").fields.customfield_124 = enteredInJira;
  const broker = connection(fixture);
  await broker.tick();
  await broker.changeLocalMode({ action: "enable" });
  const undo = { id: randomUUID(), expiresAt: Date.now() + BOARD_UNDO_MS };
  const changed = await broker.command("schedule", { key: "KAN-1", schedule: moved, previousSchedule: scheduled, undo });
  assert.equal(changed.undo.id, undo.id);
  await broker.command("undo-board-action", { undo });
  assert.deepEqual(broker.workspace.viewIssue("KAN-1").schedule, scheduled);
  assert.equal(broker.workspace.viewIssue("KAN-1").scheduleNeedsMigration, true);
  // A different installation changed the issue while this one was offline.
  fixture.issues.get("KAN-2").properties = { [SCHEDULE_PROPERTY]: { ...moved, updatedAt: new Date().toISOString() } };
  await broker.changeLocalMode({ action: "leave", sync: true, schedules: [{ key: "KAN-1", schedule: scheduled }, { key: "KAN-2", schedule: allDay }] });
  await broker.tick();
  assert.equal(broker.publicStatus().queue.pending, 0);
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), scheduled);
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-2")), moved);
  assert.equal(fixture.issues.get("KAN-1").fields.customfield_124, enteredInJira);

  fixture.faults.set("GET /rest/api/3/issue/KAN-1/editmeta", { status: 403 });
  await broker.command("schedule", { key: "KAN-1", schedule: clear });
  await broker.tick();
  assert.equal(broker.publicStatus().queue.pending, 0);
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), clear);
  assert.equal(fixture.issues.get("KAN-1").fields.customfield_124, enteredInJira);
});

test("Sync now retries the old properties-only schedule failures and leaves other failures for review", async () => {
  const fixture = jiraFixture();
  const broker = connection(fixture);
  await broker.tick();
  await broker.changeLocalMode({ action: "enable" });
  await broker.command("schedule", { key: "KAN-1", schedule: scheduled });
  await broker.command("schedule", { key: "KAN-2", schedule: allDay });

  const scheduleWrite = (key) => `PUT /rest/api/3/issue/${key}/properties/${SCHEDULE_PROPERTY}`;
  fixture.faults.set(scheduleWrite("KAN-1"), { status: 400, payload: { errorMessages: ["one of 'fields' or 'update' required"] } });
  fixture.faults.set(scheduleWrite("KAN-2"), { status: 403 });
  await broker.changeLocalMode({ action: "leave", sync: true });
  await broker.tick();
  const queue = broker.publicStatus().queue;
  assert.equal(queue.attention, 2);
  assert.deepEqual(broker.workspace.viewIssue("KAN-1").schedule, scheduled);

  fixture.faults.clear();
  const restarted = connection(fixture);
  await restarted.connect();
  await restarted.command("issues");
  assert.equal(restarted.publicStatus().queue.attention, 2);
  const synced = await restarted.command("issues", { refresh: true });
  assert.deepEqual(remoteSchedule(fixture.issues.get("KAN-1")), scheduled);
  assert.deepEqual(synced.queue.entries.map(({ key, status }) => [key, status]), [["KAN-2", "failed"]]);
  assert.equal(fixture.issues.get("KAN-2").properties?.[SCHEDULE_PROPERTY], undefined);
});

test("a rejected display field still saves the schedule on the issue", async () => {
  const fixture = jiraFixture();
  fixture.state.scheduleField = true;
  const broker = connection(fixture);
  await broker.tick();
  fixture.faults.set("PUT /rest/api/3/issue/KAN-1", { status: 400 });
  await broker.command("schedule", { key: "KAN-1", schedule: scheduled });
  await broker.tick();
  assert.equal(broker.publicStatus().queue.pending, 0);
  const issue = fixture.issues.get("KAN-1");
  assert.equal(issue.fields.customfield_124, undefined);
  assert.deepEqual(remoteSchedule(issue), scheduled);
});
