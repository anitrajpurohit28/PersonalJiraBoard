"use client";

import { useId } from "react";

import type { TaskSchedule } from "../../lib/task-schedule.mjs";

const durationPresets = [15, 30, 45, 60, 90, 120];

export function TaskScheduleField({ value, onChange, disabled = false }: {
  value: TaskSchedule;
  onChange: (value: TaskSchedule) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const currentDuration = value.durationMinutes;
  const isCustomDuration = currentDuration !== null && !durationPresets.includes(currentDuration);

  return <fieldset className="task-schedule-fields" disabled={disabled}>
    <div className="task-schedule-grid">
      <div>
        <label htmlFor={id + "-date"}>Scheduled date</label>
        <div className="task-schedule-control">
          <input id={id + "-date"} type="date" value={value.scheduledFor || ""}
            onChange={(event) => onChange({ ...value, scheduledFor: event.currentTarget.value || null })} />
          <button type="button" aria-label="Clear scheduled date" disabled={!value.scheduledFor}
            onClick={() => onChange({ ...value, scheduledFor: null })}>Clear</button>
        </div>
      </div>
      <div>
        <label htmlFor={id + "-time"}>Start time</label>
        <div className="task-schedule-control">
          <input id={id + "-time"} type="time" value={value.scheduledTime || ""}
            onChange={(event) => onChange({ ...value, scheduledTime: event.currentTarget.value || null })} />
          <button type="button" aria-label="Clear start time" disabled={!value.scheduledTime}
            onClick={() => onChange({ ...value, scheduledTime: null })}>Clear</button>
        </div>
      </div>
      <div>
        <label htmlFor={id + "-duration"}>Duration in minutes</label>
        <div className="task-schedule-control">
          <select id={id + "-duration"} value={currentDuration ?? ""}
            onChange={(event) => onChange({ ...value, durationMinutes: Number(event.currentTarget.value) })}>
            <option value="" hidden disabled>No duration</option>
            {isCustomDuration ? <option value={currentDuration} hidden disabled>{currentDuration}</option> : null}
            {durationPresets.map((minutes) => <option value={minutes} key={minutes}>{minutes}</option>)}
          </select>
          <button type="button" aria-label="Clear duration" disabled={currentDuration === null}
            onClick={() => onChange({ ...value, durationMinutes: null })}>Clear</button>
        </div>
      </div>
    </div>
  </fieldset>;
}
