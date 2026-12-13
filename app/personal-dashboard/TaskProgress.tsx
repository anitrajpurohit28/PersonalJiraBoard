"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

export function TaskProgressSlider({ value, onCommit, disabled }: {
  value: number;
  onCommit: (value: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? value;

  useEffect(() => {
    const control = input.current;
    if (!control) return;
    // Save on release or a keyboard change while keeping the percentage live during a drag.
    const commit = () => {
      onCommit(control.valueAsNumber);
      setPreview(null);
    };
    control.addEventListener("change", commit);
    return () => control.removeEventListener("change", commit);
  }, [onCommit]);

  return (
    <div className="task-completion-control">
      <div className="task-completion-caption">
        <label htmlFor={id}>Completion</label>
        <span aria-hidden="true">{shown}%</span>
      </div>
      <div className="task-completion-range">
        <span aria-hidden="true">0%</span>
        <input
          ref={input}
          id={id}
          type="range"
          min={0}
          max={100}
          step={1}
          value={shown}
          aria-valuetext={shown + "% complete"}
          style={{ "--completion-fill": shown + "%" } as CSSProperties}
          disabled={disabled}
          onChange={(event) => setPreview(event.currentTarget.valueAsNumber)}
          onBlur={() => setPreview(null)}
        />
        <span aria-hidden="true">100%</span>
      </div>
    </div>
  );
}

export function TaskProgressLine({ value, title }: { value: number; title: string }) {
  if (!value) return null;
  return (
    <span
      className="task-progress-line"
      role="progressbar"
      aria-label={"Completion of " + title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      title={value + "% complete"}
    >
      <span style={{ width: value + "%" }} />
    </span>
  );
}
