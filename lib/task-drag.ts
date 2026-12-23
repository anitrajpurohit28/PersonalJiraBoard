import { descriptionWithoutFiles } from "./local-file-references.mjs";
import type { Task } from "./task-types";

const taskDragType = "application/x-pjb-calendar-task";

export function hasTaskDragData(transfer: Pick<DataTransfer, "types">) {
  return transfer.types.includes(taskDragType);
}

export function readTaskDragId(transfer: Pick<DataTransfer, "types" | "getData">): number | null {
  if (!hasTaskDragData(transfer)) return null;
  const raw = transfer.getData(taskDragType);
  const id = Number(raw);
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(id) ? id : null;
}

export function writeTaskDragId(transfer: Pick<DataTransfer, "setData">, id: number) {
  transfer.setData(taskDragType, String(id));
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function writeTaskDragData(transfer: Pick<DataTransfer, "effectAllowed" | "setData">, task: Pick<Task, "id" | "title" | "description">) {
  transfer.effectAllowed = "copyMove";
  transfer.setData("text/plain", task.title);
  // A plain-text drop creates a single title. Rich-text targets can also keep the description.
  const description = descriptionWithoutFiles(task.description).trim();
  if (description) {
    const body = escapeHtml(description).replaceAll("\n", "<br>");
    transfer.setData("text/html", `<p>${escapeHtml(task.title)}</p><p>${body}</p>`);
  }
  writeTaskDragId(transfer, task.id);
}
