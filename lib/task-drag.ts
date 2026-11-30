import { descriptionParts } from "./local-file-references.mjs";
import type { Task } from "./task-types";

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function writeTaskDragData(transfer: Pick<DataTransfer, "effectAllowed" | "setData">, task: Pick<Task, "title" | "description">) {
  transfer.effectAllowed = "copyMove";
  transfer.setData("text/plain", task.title);
  // A plain-text drop creates a single title. Rich-text targets can also keep the description.
  const description = descriptionParts(task.description).body.trim();
  if (description) {
    const body = escapeHtml(description).replaceAll("\n", "<br>");
    transfer.setData("text/html", `<p>${escapeHtml(task.title)}</p><p>${body}</p>`);
  }
}
