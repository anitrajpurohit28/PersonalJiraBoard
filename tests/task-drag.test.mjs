import test from "node:test";
import assert from "node:assert/strict";
import { hasTaskDragData, readTaskDragId, writeTaskDragData } from "../lib/task-drag.ts";

test("a task drag supplies a calendar ID, a title and a safe rich-text description", () => {
  const formats = new Map();
  const transfer = { effectAllowed: "none", setData: (type, value) => formats.set(type, value) };
  writeTaskDragData(transfer, {
    id: 23,
    title: "Review <draft> & send",
    description: "First line\r\nfile:///Users/example/private.txt\r\nSecond <line>",
  });
  assert.equal(transfer.effectAllowed, "copyMove");
  assert.equal(formats.get("text/plain"), "Review <draft> & send");
  assert.equal(formats.get("text/html"), "<p>Review &lt;draft&gt; &amp; send</p><p>First line<br>Second &lt;line&gt;</p>");
  const drop = { types: [...formats.keys()], getData: (type) => formats.get(type) ?? "" };
  assert.equal(hasTaskDragData(drop), true);
  assert.equal(readTaskDragId(drop), 23);
});

test("a task without a description exports its title to external apps", () => {
  const formats = new Map();
  const transfer = { effectAllowed: "none", setData: (type, value) => formats.set(type, value) };
  writeTaskDragData(transfer, { id: 1, title: "Book appointment", description: "" });
  assert.equal(formats.get("text/plain"), "Book appointment");
  assert.equal(formats.has("text/html"), false);
});

test("calendar drops ignore plain text and reject malformed IDs", () => {
  const formats = new Map();
  const drop = { get types() { return [...formats.keys()]; }, getData: (type) => formats.get(type) || "" };
  formats.set("text/plain", "123");
  assert.equal(hasTaskDragData(drop), false);
  assert.equal(readTaskDragId(drop), null);

  writeTaskDragData({ setData: (type, value) => formats.set(type, value) }, { id: 123, title: "Task", description: "" });
  const privateType = drop.types.find((type) => type !== "text/plain");
  for (const invalid of ["", "0", "-4", " 4", "4.5", "4e2", "0x4", "9007199254740992"]) {
    formats.set(privateType, invalid);
    assert.equal(readTaskDragId(drop), null, invalid);
  }
});
