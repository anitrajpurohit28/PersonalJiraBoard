"use client";

import { useState } from "react";
import { storageNamespace } from "../../config/settings.mjs";
import { completionGoals } from "../../lib/completion-report";

type Goals = { daily: number; weekly: number };

export function CompletionGoals({ areaId, areaName, today, completions }: {
  areaId: string; areaName: string; today: string; completions: readonly { day: string }[];
}) {
  const storageKey = `${storageNamespace}-completion-goals-${areaId}`;
  const [goals, setGoals] = useState<Goals>(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(storageKey) || "{}");
      return { daily: goalValue(raw.daily), weekly: goalValue(raw.weekly) };
    } catch { return { daily: 0, weekly: 0 }; }
  });
  const [error, setError] = useState("");
  const counts = completionGoals(completions, today);
  function write(period: keyof Goals, input: string) {
    const value = Number(input);
    if (!Number.isInteger(value) || value < 0 || value > 999) return;
    const next = { ...goals, [period]: value };
    setGoals(next);
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)); setError(""); }
    catch { setError("This browser could not save your goals on this device."); }
  }
  return <section className="completion-goals" aria-label={`Completion goals for ${areaName}`}>
    {error ? <p role="alert" className="notice error">{error}</p> : null}
    {(["daily", "weekly"] as const).map((period) => {
      const label = period === "daily" ? "Daily goal" : "Weekly goal";
      const count = counts[period], target = goals[period];
      return <section key={period} className="completion-goal">
        <label>{label}<input type="number" min="0" max="999" step="1" placeholder="Off" value={target || ""}
          onChange={(event) => write(period, event.target.value)} /></label>
        <p>{target ? `${count} of ${target} completed` : `${count} completed ${period === "daily" ? "today" : "this week"}`}</p>
        {target ? <progress aria-label={label + " progress"} max={target} value={Math.min(count, target)} /> : null}
      </section>;
    })}
  </section>;
}

function goalValue(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 999 ? value : 0;
}
