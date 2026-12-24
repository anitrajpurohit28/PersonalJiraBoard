"use client";
import { useId } from "react";
import type { TaskArea as Area } from "../../lib/task-areas";

export function TaskArea({ areas, value, inherited, disabled, onChange }: { areas: Area[]; value: string | null; inherited?: boolean; disabled: boolean; onChange: (id: string | null) => void }) {
  const id = useId();
  return <section className="task-area-section" aria-label="Task area">
    <label htmlFor={id}>Area</label>
    <select id={id} value={value || ""} disabled={disabled || inherited} onChange={(event) => onChange(event.target.value || null)}><option value="">Unassigned</option>{areas.map((area) => <option key={area.id} value={area.id} disabled={Boolean(area.disabled)}>{area.name}{area.disabled ? " (disabled)" : ""}</option>)}</select>
    {inherited ? <p className="muted">Follows the parent task. Moving the parent moves all its subtasks.</p> : null}
  </section>;
}
