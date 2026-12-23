"use client";

import type { TaskRecurrence } from "../../lib/task-recurrence.mjs";

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const days = [1, 2, 3, 4, 5, 6, 0];

export function TaskRepeatField({ value, onChange, disabled = false }: {
  value: TaskRecurrence | null; onChange: (rule: TaskRecurrence | null) => void; disabled?: boolean;
}) {
  return <section aria-label="Task recurrence" className="task-repeat">
    <label>Repeat<select aria-label="Repeat" value={value?.frequency ?? ""} disabled={disabled} onChange={(event) => {
      const frequency = event.target.value as TaskRecurrence["frequency"] | "";
      onChange(frequency ? { frequency, interval: value?.interval ?? 1 } : null);
    }}>
      <option value="">Never</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
      <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
    </select></label>
    {value ? <>
      <label>Repeat interval<input type="number" min={1} max={365} step={1} value={value.interval} disabled={disabled}
        onChange={(event) => {
          const interval = event.target.valueAsNumber;
          if (Number.isInteger(interval) && interval >= 1 && interval <= 365) onChange({ ...value, interval });
        }} /></label>
      {value.frequency === "weekly" ? <div role="group" aria-label="Repeat on weekdays">
        {days.map((day) => <button type="button" key={day} aria-pressed={value.weekdays?.includes(day) ?? false} disabled={disabled}
          onClick={() => {
            const weekdays = value.weekdays?.includes(day) ? value.weekdays.filter((item) => item !== day) : [...(value.weekdays || []), day];
            onChange({ frequency: value.frequency, interval: value.interval, ...(weekdays.length ? { weekdays } : {}) });
          }}>{dayNames[day]}</button>)}
      </div> : null}
      <small className="muted">Repeat works without a schedule. Add a date and start time to place it on the hourly calendar.</small>
    </> : null}
  </section>;
}
