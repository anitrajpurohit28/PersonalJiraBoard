"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { completionCsv, completionRows, datedCompletions, financialYearReports, monthlyTotalsCsv } from "../../lib/completion-report";
import type { Task } from "../../lib/task-types";
import { areaChoices, type TaskArea } from "../../lib/task-areas";
import { hasNativeFiles, nativeFiles } from "./native-local-files";
import { TaskModal } from "./TaskModal";
import { CompletionGoals } from "./CompletionGoals";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const numberFormat = new Intl.NumberFormat();
const changeFormat = new Intl.NumberFormat(undefined, { signDisplay: "always" });
const percentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1, signDisplay: "always" });

type FinancialYearReport = ReturnType<typeof financialYearReports>[number];

function YearChart({ report, maxCount }: { report: FinancialYearReport; maxCount: number }) {
  const { year, months, total, comparison, yearToDate } = report;
  const difference = comparison?.difference ?? 0;
  const change = difference === 0 ? "No change"
    : `${changeFormat.format(difference)} ${Math.abs(difference) === 1 ? "task" : "tasks"}${comparison?.previousTotal ? ` (${percentFormat.format(difference / comparison.previousTotal)})` : ""}`;

  return (
    <figure className="report-year">
      <figcaption className="report-year-heading">
        <div>
          <h3>FY {year}</h3>
          <p>Apr {year} – Mar {year + 1}</p>
        </div>
        <div className="report-year-metrics">
          <strong>{numberFormat.format(total)} completed</strong>
          {comparison ? <span data-change={Math.sign(difference)}>{change} vs {yearToDate ? "the same period last year" : `FY ${year - 1}`}</span> : null}
        </div>
      </figcaption>
      <ol className="report-chart" aria-label={`Monthly completions in financial year ${year}`}>
        {months.map(({ label, count }) => (
          <li key={label}>
            <span className="sr-only">{label} {numberFormat.format(count)} completed</span>
            <div className="report-bar-track" aria-hidden="true">
              <strong>{numberFormat.format(count)}</strong>
              {count ? <span className="report-bar" style={{ "--report-bar-ratio": count / maxCount } as CSSProperties} /> : null}
            </div>
            <span className="report-bar-month" aria-hidden="true">{label}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function TaskCompletionReports({ tasks, areas, initialAreaId, today, onClose, onOpenTask }: {
  tasks: readonly Task[];
  areas: readonly TaskArea[];
  initialAreaId: string;
  today: string;
  onClose: () => void;
  onOpenTask: (id: number) => void;
}) {
  const [view, setView] = useState<"monthly" | "tasks" | "goals">("monthly");
  const [selectedAreaId, setSelectedAreaId] = useState(initialAreaId);
  const [fromDate, setFromDate] = useState<string | null>(null);
  const [toDate, setToDate] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [exportError, setExportError] = useState("");
  const areaNames = useMemo(() => new Map(areaChoices(areas).map((area) => [area.id, area.name])), [areas]);
  const areaId = areaNames.has(selectedAreaId) ? selectedAreaId : "";
  const areaName = areaNames.get(areaId) ?? "Unassigned";
  const { dated, undated } = useMemo(() => datedCompletions(tasks, areaId), [tasks, areaId]);
  const reports = useMemo(() => financialYearReports(dated, today), [dated, today]);
  const maxCount = reports.reduce((max, { months }) => Math.max(max, ...months.map((month) => month.count)), 1);
  const latestCompletion = dated[0]?.day ?? today;
  const from = fromDate ?? dated.at(-1)?.day ?? today;
  const to = toDate ?? (latestCompletion > today ? latestCompletion : today);
  const validRange = Boolean(from && to && from <= to);
  const rows = useMemo(() => validRange && view === "tasks" ? completionRows(dated, from, to, areaNames) : [], [dated, from, to, areaNames, validRange, view]);
  const canExport = view === "monthly" ? dated.length > 0 : rows.length > 0;

  function clearExportStatus() {
    setExportMessage("");
    setExportError("");
  }

  function selectArea(id: string) {
    if (id === areaId) return;
    setSelectedAreaId(id);
    setFromDate(null);
    setToDate(null);
    clearExportStatus();
  }

  async function exportCsv() {
    clearExportStatus();
    setExporting(true);
    try {
      const name = view === "monthly" ? "monthly-completions.csv" : `completed-tasks-${from}-to-${to}.csv`;
      const text = view === "monthly" ? monthlyTotalsCsv(reports, areaName) : completionCsv(rows);
      if (hasNativeFiles()) {
        const result = await nativeFiles("save-report", { name, text });
        if (result.saved) setExportMessage("CSV saved.");
      } else {
        const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "The CSV could not be exported.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <TaskModal title="Reports" onClose={onClose} busy={exporting} headerContent={
      <div className="area-options report-areas" role="group" aria-label="Report areas">
        {Array.from(areaNames, ([id, name]) => (
          <button type="button" key={id} title={name} disabled={exporting} aria-pressed={areaId === id} onClick={() => selectArea(id)}>
            <span className="area-name">{name}</span>
          </button>
        ))}
      </div>
    }>
      <div className="completion-reports">
        <div className="report-tools">
          <div className="segmented report-views" role="group" aria-label="Report view">
            <button type="button" disabled={exporting} aria-pressed={view === "monthly"} onClick={() => { setView("monthly"); clearExportStatus(); }}>Monthly charts</button>
            <button type="button" disabled={exporting} aria-pressed={view === "tasks"} onClick={() => { setView("tasks"); clearExportStatus(); }}>Completed tasks</button>
            <button type="button" disabled={exporting} aria-pressed={view === "goals"} onClick={() => { setView("goals"); clearExportStatus(); }}>Goals</button>
          </div>
          {view !== "goals" ? <button type="button" disabled={!canExport || exporting} onClick={() => void exportCsv()}>{exporting ? "Saving…" : "Export CSV"}</button> : null}
        </div>
        {exportMessage ? <p className="notice" role="status">{exportMessage}</p> : null}
        {exportError ? <p className="notice error" role="alert">{exportError}</p> : null}
        {undated ? <p className="report-note">{numberFormat.format(undated)} {undated === 1 ? "task has" : "tasks have"} no completion date and {undated === 1 ? "is" : "are"} omitted from date reports.</p> : null}

        {view === "goals" ? <CompletionGoals key={areaId} areaId={areaId} areaName={areaName} today={today} completions={dated} /> : view === "monthly" ? (
          <section className="report-years" aria-label="Completions by financial year">
            {reports.map((report) => <YearChart key={report.year} report={report} maxCount={maxCount} />)}
          </section>
        ) : (
          <section aria-label="Completed tasks by date">
            <div className="report-dates">
              <label>From<input type="date" required value={from} disabled={exporting} onChange={(event) => { setFromDate(event.target.value); clearExportStatus(); }} /></label>
              <label>To<input type="date" required value={to} disabled={exporting} onChange={(event) => { setToDate(event.target.value); clearExportStatus(); }} /></label>
            </div>
            {!validRange ? <p className="notice error" role="alert">{from && to ? "The To date must be on or after the From date." : "Choose both dates."}</p> : (
              <>
                <p className="report-result" role="status">{numberFormat.format(rows.length)} completed {rows.length === 1 ? "task" : "tasks"}</p>
                {rows.length > 0 ? <div className="report-table-wrap">
                  <table className="report-table" aria-label="Tasks completed in the selected date range">
                    <thead><tr><th scope="col">Completed</th><th scope="col">Task</th><th scope="col">Area</th><th scope="col">Type</th></tr></thead>
                    <tbody>{rows.map((row) => <tr key={row.id}>
                      <td><time dateTime={row.day}>{dateFormat.format(new Date(`${row.day}T00:00:00Z`))}</time></td>
                      <td><button type="button" className="report-task-link" onClick={() => onOpenTask(row.id)}>{row.title}</button>{row.key ? <small>{row.key}</small> : null}</td>
                      <td>{row.area}</td>
                      <td>{row.type}</td>
                    </tr>)}</tbody>
                  </table>
                </div> : null}
              </>
            )}
          </section>
        )}
      </div>
    </TaskModal>
  );
}
