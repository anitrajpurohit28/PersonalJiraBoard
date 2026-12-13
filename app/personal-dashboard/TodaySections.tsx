"use client";

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import type { Task } from "../../lib/task-types";
import { TODAY_SECTIONS, splitTodaySections, type TaskGroup, type TodaySection } from "../../lib/board-tasks";
import { writeTaskDragData } from "../../lib/task-drag";

const shortcut = "Alt+ArrowUp Alt+ArrowDown";
const moveHint = "Drag to another Today section, or press Alt+Up or Alt+Down.";

type TodayItem = { task: Task; section: TodaySection };
export type TodayPlacement = {
  title: string;
  shortcut: string;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};
export type TodayPlacementForTask = (task: Task) => TodayPlacement;

export function TodaySections({ groups, day, disabled, onMove, renderCard }: {
  groups: TaskGroup[];
  day: string;
  disabled: boolean;
  onMove: (task: Task, section: TodaySection) => Promise<boolean>;
  renderCard: (group: TaskGroup, placement: TodayPlacementForTask) => ReactNode;
}) {
  const board = useRef<HTMLElement>(null);
  const drag = useRef<TodayItem | null>(null);
  const saving = useRef(false);
  const [focusId, setFocusId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<TodaySection | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (focusId !== null) board.current?.querySelector<HTMLButtonElement>('[data-today-task="' + focusId + '"]')?.focus();
  }, [focusId]);

  async function move(item: TodayItem, section: TodaySection, keyboard = false) {
    if (disabled || saving.current || item.section === section) return;
    saving.current = true;
    setFocusId(null);
    setMessage("");
    try {
      if (!await onMove(item.task, section)) return;
      const label = TODAY_SECTIONS.find(({ id }) => id === section)?.label;
      setMessage(item.task.title + " moved to " + label + ".");
      if (keyboard) setFocusId(item.task.id);
    } finally {
      saving.current = false;
    }
  }

  function endDrag() {
    drag.current = null;
    setDropTarget(null);
  }

  function placement(task: Task, section: TodaySection): TodayPlacement {
    return {
      title: moveHint,
      shortcut,
      onDragStart(event) {
        if (disabled || saving.current) { event.preventDefault(); return; }
        drag.current = { task, section };
        writeTaskDragData(event.dataTransfer, task);
      },
      onDragEnd: endDrag,
      onKeyDown(event) {
        if (!event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const index = TODAY_SECTIONS.findIndex(({ id }) => id === section);
        const next = TODAY_SECTIONS[index + (event.key === "ArrowUp" ? -1 : 1)];
        if (next) void move({ task, section }, next.id, true);
      },
    };
  }

  return (
    <section ref={board} className="today-board" aria-label="Today's tasks">
      <span className="sr-only" role="status">{message}</span>
      {splitTodaySections(groups, day).map(({ id, label, groups: entries, count }) => (
        <section
          key={id}
          className="today-section"
          data-section={id}
          data-drop-target={dropTarget === id || undefined}
          aria-label={label}
          onDragOver={(event) => {
            if (!drag.current || drag.current.section === id || disabled || saving.current) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget(id);
          }}
          onDragLeave={(event) => {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
            setDropTarget((previous) => previous === id ? null : previous);
          }}
          onDrop={(event) => {
            const item = drag.current;
            if (!item) return;
            event.preventDefault();
            endDrag();
            void move(item, id);
          }}
        >
          <h2>{label} <span>{count}</span></h2>
          {entries.length > 0 && (
            <div className="today-grid">{entries.map((group) => renderCard(group, (task) => placement(task, id)))}</div>
          )}
        </section>
      ))}
    </section>
  );
}
