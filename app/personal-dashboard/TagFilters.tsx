"use client";

import { useId } from "react";
import { boardTagShortcut, isBoardControlKey, type TaskTag } from "../../lib/task-tags";
import { useTagShortcuts } from "./useTagShortcuts";

export function TagFilters({ tags, selected, onToggle, onClear, shortcutsEnabled }: { tags: TaskTag[]; selected: string[]; onToggle: (id: string) => void; onClear: () => void; shortcutsEnabled: boolean }) {
  const helpId = useId();
  useTagShortcuts(tags, shortcutsEnabled, onToggle, "board");
  return <section className="toolbar-tags" aria-label="Filter by tags">
    <div className="tag-filter-heading">
      <span className="toolbar-label">Tags</span>
      <button type="button" className="tag-filter-reset" aria-pressed={!selected.length} onClick={onClear} title="Clear tag filters and show all tags">All</button>
      {selected.length ? <span className="tag-filter-count">{selected.length} selected</span> : null}
    </div>
    <div className="tag-filters" role="group" aria-label="Task tag filters" aria-describedby={helpId}>
      {tags.map((tag) => {
        const shortcut = boardTagShortcut(tag)?.toUpperCase();
        const commandOnly = Boolean(shortcut && isBoardControlKey(shortcut));
        return <button type="button" key={tag.id} aria-pressed={selected.includes(tag.id)} onClick={() => onToggle(tag.id)}
          title={shortcut ? `${tag.name} · ${commandOnly ? "Cmd" : "Cmd/Ctrl"} + ${shortcut}` : tag.name}
          aria-keyshortcuts={shortcut ? `${commandOnly ? "" : `Control+${shortcut} `}Meta+${shortcut}` : undefined}>
          <span className="tag-filter-name">{tag.name}</span>
        </button>;
      })}
    </div>
    <span className="sr-only" id={helpId}>Show tasks that have every selected tag. All selected tags must be on the same task or subtask. Select All to clear the tag filters.</span>
  </section>;
}
