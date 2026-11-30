"use client";

import type { Task } from "../../lib/task-types";

export type UndoAction = () => Promise<Task[] | null>;

export function UndoNotice({ message, busy, floating, onUndo }: { message: string; busy: boolean; floating?: boolean; onUndo: () => Promise<unknown> }) {
  return <div className={`notice undo-notice${floating ? " floating" : ""}`}>
    <span role="status">{message}</span>
    <button type="button" disabled={busy} onClick={() => void onUndo()}>Undo</button>
  </div>;
}
