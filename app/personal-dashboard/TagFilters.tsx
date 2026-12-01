"use client";

import { useId } from "react";
import type { TaskTag } from "../../lib/task-tags";

export function TagFilters({ tags, selected, onToggle, onClear }: { tags: TaskTag[]; selected: string[]; onToggle: (id: string) => void; onClear: () => void }) {
  const helpId = useId();
  return <section className="toolbar-tags" aria-label="Filter by tags">
    <div className="tag-filter-heading">
      <span className="toolbar-label">Tags</span>
      <button type="button" className="tag-filter-reset" aria-pressed={!selected.length} onClick={onClear} title="Clear tag filters and show all tags">All</button>
      {selected.length ? <span className="tag-filter-count">{selected.length} selected</span> : null}
    </div>
    <div className="tag-filters" role="group" aria-label="Task tag filters" aria-describedby={helpId}>
      {tags.map((tag) => <button type="button" key={tag.id} aria-pressed={selected.includes(tag.id)} onClick={() => onToggle(tag.id)} title={tag.name}>
        <span className="tag-filter-name">{tag.name}</span>
      </button>)}
    </div>
    <span className="sr-only" id={helpId}>Show tasks that have every selected tag. All selected tags must be on the same task or subtask. Select All to clear the tag filters.</span>
  </section>;
}
