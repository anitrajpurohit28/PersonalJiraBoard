import test from "node:test";
import assert from "node:assert/strict";
import { writeTaskDragData } from "../lib/task-drag.ts";

test("a task drag supplies its title to text targets and a safe description to rich-text targets", () => {
  const formats = new Map();
  const transfer = { effectAllowed: "none", setData: (type, value) => formats.set(type, value) };
  writeTaskDragData(transfer, {
    title: "Review <draft> & send",
    description: "First line\r\nfile:///Users/example/private.txt\r\nSecond <line>",
  });
  assert.equal(transfer.effectAllowed, "copyMove");
  assert.equal(formats.get("text/plain"), "Review <draft> & send");
  assert.equal(formats.get("text/html"), "<p>Review &lt;draft&gt; &amp; send</p><p>First line<br>Second &lt;line&gt;</p>");
});

test("a task without a description exports only its title", () => {
  const formats = new Map();
  const transfer = { effectAllowed: "none", setData: (type, value) => formats.set(type, value) };
  writeTaskDragData(transfer, { title: "Book appointment", description: "" });
  assert.deepEqual([...formats], [["text/plain", "Book appointment"]]);
});
