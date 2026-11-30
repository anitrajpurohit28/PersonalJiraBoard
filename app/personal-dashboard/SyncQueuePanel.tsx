"use client";

import { useEffect, useRef, useState } from "react";
import type { JiraSession, SyncQueue } from "../../lib/task-types";
import { needsSyncAttention } from "../../lib/board-sync";
import { TaskModal } from "./TaskModal";
import { requestJson } from "./api";

export function SyncQueuePanel({ session, status, syncError, targetKey, syncing, busy: connectionBusy, onClose, onChanged, onConnect, onPause, onSync }: {
  session: JiraSession | null; status: string; syncError: string; targetKey: string | null; syncing: boolean; busy: boolean;
  onClose: () => void; onChanged: () => Promise<void>; onConnect: () => void; onPause: () => void; onSync: () => void;
}) {
  const [queue, setQueue] = useState<SyncQueue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const shownQueue = queue && queue.revision >= (session?.queue?.revision ?? -1) ? queue : session?.queue;
  const entries = shownQueue?.entries || [];
  const target = (targetKey ? entries.find((entry) => entry.key === targetKey && needsSyncAttention(entry)) : null) || entries.find(needsSyncAttention);
  const targetId = target?.id;
  const targetRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!targetId) return;
    targetRef.current?.scrollIntoView({ block: "nearest" });
    targetRef.current?.focus({ preventScroll: true });
  }, [targetId]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void requestJson("/api/jira/queue").then((next) => {
        if (!cancelled) { setQueue(next); setLoadError(""); }
      }).catch((error) => { if (!cancelled) setLoadError(error.message); });
    };
    load(); const timer = window.setInterval(load, 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);
  async function action(id: string, type: "retry" | "discard", uncertain: boolean) {
    const message = type === "discard" ? "Discard this local change? For a new unsynced task, its local subtasks, comments and attachments will also be discarded." : uncertain ? "Check Jira first: it may already have saved this change. Retry only after confirming it is missing, to avoid duplicates. Retry now?" : "Keep your saved change and retry it against Jira's current version?";
    if (!window.confirm(message)) return;
    setBusy(true); setError("");
    try { setQueue(await requestJson("/api/jira/queue", { method: "POST", body: JSON.stringify({ action: type, id, confirm: true }) })); await onChanged(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to update the pending change."); }
    finally { setBusy(false); }
  }
  const lastSynced = shownQueue?.lastSyncedAt ? new Date(shownQueue.lastSyncedAt) : null;
  const connectionMessage = session?.paused ? "Sync is paused." : session?.connectionError || (!session?.connected ? session?.message : "");
  const canSync = session?.connected || Boolean(session?.hasCredential && !session.paused);
  return <TaskModal title="Jira sync" busy={busy} onClose={onClose}>
    <strong>{status}</strong>
    {lastSynced && Number.isFinite(lastSynced.getTime()) ? <p className="muted">Last synced {lastSynced.toLocaleString()}</p> : null}
    {connectionMessage ? <p className="muted">{connectionMessage}</p> : null}
    {syncError ? <p className="notice error" role="alert">{syncError}</p> : null}
    <div className="item-actions sync-controls">
      {canSync ? <>
        <button type="button" disabled={connectionBusy || syncing || busy} onClick={onSync}>Sync now</button>
        <button type="button" disabled={connectionBusy || busy} onClick={onPause}>Pause sync</button>
      </> : <button type="button" disabled={connectionBusy || busy} onClick={onConnect}>{session?.paused && session.phase !== "error" ? "Resume sync" : "Connect Jira"}</button>}
    </div>
    {error || loadError ? <p className="notice error" role="alert">{error || loadError}</p> : null}
    {shownQueue?.pending ? <p className="muted">{shownQueue.pending} pending{shownQueue.attention ? ` · ${shownQueue.attention} need attention` : ""}</p> : null}
    {!shownQueue && !loadError ? <p>Loading pending changes…</p> : entries.map((entry) => <article className={`sync-entry${needsSyncAttention(entry) ? " needs-attention" : ""}`} tabIndex={-1} ref={entry.id === targetId ? targetRef : undefined} key={entry.id}>
      <strong>{entry.label} · {entry.title}</strong><small>{entry.status === "sending" ? "Syncing…" : needsSyncAttention(entry) ? "Needs attention" : "Saved on this device"}{entry.key && !entry.key.startsWith("local:") ? ` · ${entry.key}` : ""}</small>
      {entry.error ? <p>{entry.error}</p> : null}
      {entry.conflicts.map((conflict) => <div className="conflict-comparison" key={conflict.field}><strong>{conflict.field}</strong><p>Jira: {conflict.remote || "(empty)"}</p><p>Your change: {conflict.local || "(empty)"}</p></div>)}
      {entry.status !== "sending" ? <div className="item-actions">{entry.status !== "pending" ? <button disabled={busy} onClick={() => void action(entry.id, "retry", entry.status === "uncertain")}>{entry.status === "conflict" ? "Keep my changes" : "Retry"}</button> : null}<button className="danger" disabled={busy || entry.status === "uncertain"} onClick={() => void action(entry.id, "discard", false)}>Discard local change</button></div> : null}
    </article>)}
  </TaskModal>;
}
