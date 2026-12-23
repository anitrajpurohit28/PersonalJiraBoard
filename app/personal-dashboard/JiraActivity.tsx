"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { adfText } from "../../lib/jira-fields.mjs";
import type { JiraSession, SyncQueue, Task } from "../../lib/task-types";
import { LinkedText, DraftLinks } from "./LinkedText";
import { requestJson } from "./api";
import { JiraTaskLink, WebJiraLink } from "./JiraTaskLink";
import type { JiraUploadedFile } from "./JiraUploadedFiles";

type Comment = { id: string; body: unknown; author?: { accountId?: string; displayName?: string }; created?: string; pending?: boolean };
type Link = { id: string; type?: { id: string; inward: string; outward: string }; inwardIssue?: { key: string; fields?: { summary?: string } }; outwardIssue?: { key: string; fields?: { summary?: string } }; pending?: boolean };
type Activity = {
  comments: Comment[];
  links: Link[];
  linkTypes: Array<{ id: string; inward: string; outward: string }>;
  attachments: JiraUploadedFile[];
  accountId: string;
  cached?: boolean;
  issue: { key: string; fields: { updated?: string }; cachedComments?: Task["comments"] };
  queue: SyncQueue;
};
type MutateActivity = (action: string, payload: Record<string, unknown>) => Promise<boolean>;

function pendingActivity(queue: SyncQueue | undefined, key: string | undefined) {
  return JSON.stringify(queue?.entries.filter((entry) => entry.key === key && /^(comment|link|attachment)-/.test(entry.type)).map((entry) => entry.id) ?? []);
}

export function useJiraTaskActivity(task: Task | undefined, session: JiraSession | null | undefined, onChanged: () => Promise<void>) {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState({ message: "", forFiles: false });
  const [busy, setBusy] = useState(false);
  const current = useRef<Activity | null>(null);
  const saving = useRef(false);
  const refreshAttempted = useRef<string>(undefined);
  const id = task?.id;
  const key = task?.jiraKey;
  const updated = task?.jiraUpdatedAt;
  const comments = JSON.stringify(task?.comments ?? []);
  const pending = pendingActivity(session?.queue, key);
  const refreshMissing = !session?.paused && session?.syncMode !== "local" && session?.syncMode !== "held"
    && Boolean(session?.connected || session?.phase === "cached");

  function publish(next: Activity) {
    // An older response must never replace a saved change or a newer sync result.
    if (current.current && current.current.queue.revision > next.queue.revision) return;
    current.current = next;
    setData(next);
  }

  const load = useEffectEvent((signal: AbortSignal) => {
    if (!id || !key) return;
    const known = current.current;
    const canWarm = refreshMissing && refreshAttempted.current !== key;
    if (known?.issue.key === key && (known.cached || !canWarm)
      && (Date.parse(known.issue.fields.updated || "") || 0) === (Date.parse(updated || "") || 0)
      && JSON.stringify(known.issue.cachedComments ?? []) === comments
      && (!session?.queue || session.queue.revision < known.queue.revision || pendingActivity(known.queue, key) === pending)) return;
    const url = `/api/tasks/${id}/details`;
    void requestJson(url, { signal }).then(async (next: Activity) => {
      if (signal.aborted) return;
      publish(next);
      setError((previous) => previous.forFiles ? previous : { message: "", forFiles: false });
      if (!next.cached && canWarm) {
        refreshAttempted.current = key;
        const fresh: Activity = await requestJson(`${url}?refresh=missing`, { signal });
        if (!signal.aborted) publish(fresh);
      }
    }).catch((failure) => {
      if (!signal.aborted) setError({ message: failure instanceof Error ? failure.message : "Unable to load task activity.", forFiles: false });
    });
  });
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [id, key, updated, comments, pending, refreshMissing]);

  const mutate: MutateActivity = async (action, payload) => {
    if (!id || saving.current) return false;
    const forFiles = action === "attachment-delete";
    saving.current = true;
    setBusy(true);
    setError({ message: "", forFiles });
    try {
      const { details }: { details: Activity } = await requestJson(`/api/tasks/${id}/activity`, { method: "POST", body: JSON.stringify({ action, ...payload }) });
      publish(details);
      await onChanged();
      return true;
    } catch (failure) {
      setError({ message: failure instanceof Error ? failure.message : "Unable to save this change.", forFiles });
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return { data, busy, error: error.forFiles ? "" : error.message, fileError: error.forFiles ? error.message : "", mutate };
}

export function JiraActivity({ task, tasks, data, busy, error, mutate, onOpenTask, afterComments, footer }: { task: Task; tasks: Task[]; data: Activity | null; busy: boolean; error: string; mutate: MutateActivity; onOpenTask: (id: number) => void; afterComments: ReactNode; footer: ReactNode }) {
  const [comment, setComment] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [relationship, setRelationship] = useState("");
  const [cachedTarget, setCachedTarget] = useState("");
  const operationId = useRef(crypto.randomUUID());
  const commentHelpId = useId();

  async function submitComment(event: FormEvent) {
    event.preventDefault();
    if (!comment.trim() || busy) return;
    if (await mutate(editing ? "comment-edit" : "comment-add", { body: comment, commentId: editing, operationId: operationId.current })) {
      setComment(""); setEditing(null); operationId.current = crypto.randomUUID();
    }
  }
  if (!data) return <><section className="activity-section" aria-label="Comments"><h3>Comments</h3><p role={error ? "alert" : "status"}>{error || "Loading cached activity…"}</p></section>{afterComments}{footer}</>;
  return <><section className="activity-section" aria-label="Comments">
    {error ? <p className="notice error" role="alert">{error}</p> : null}
    <h3>Comments</h3>
    {!data.cached ? <p className="muted">Existing Jira comments have not been cached yet.</p> : null}
    {data.comments.map((entry) => <article className="comment-entry" key={entry.id}>
      <small>{entry.author?.displayName || "You"}{entry.created ? ` · ${new Date(entry.created).toLocaleString()}` : ""}{entry.pending ? " · Pending sync" : ""}</small>
      <p><LinkedText text={adfText(entry.body).trimEnd()} /></p>
      {entry.author?.accountId === data.accountId ? <div className="item-actions"><button type="button" disabled={busy} onClick={() => { setEditing(entry.id); setComment(adfText(entry.body).trimEnd()); }}>Edit comment</button><button type="button" className="danger" disabled={busy} onClick={() => { if (window.confirm("Delete this Jira comment? If offline, it will be deleted when syncing resumes.")) void mutate("comment-delete", { commentId: entry.id, confirmDelete: true }); }}>Delete comment</button></div> : null}
    </article>)}
    {!data.comments.length && data.cached ? <p className="muted">No comments.</p> : null}
    <form onSubmit={(event) => void submitComment(event)}><label>{editing ? "Edit Jira comment" : "Add Jira comment"}<textarea rows={3} maxLength={32000} value={comment} disabled={busy} aria-describedby={commentHelpId} onChange={(event) => setComment(event.target.value)} onKeyDown={(event) => {
      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault();
      if (comment.trim() && !busy) event.currentTarget.form?.requestSubmit();
    }} /></label><DraftLinks text={comment} /><small id={commentHelpId}>Enter to save · Shift+Enter for a new line</small><div className="item-actions">{editing ? <button type="button" disabled={busy} onClick={() => { setEditing(null); setComment(""); }}>Cancel edit</button> : null}<button disabled={busy || !comment.trim()}>{editing ? "Save comment" : "Add comment"}</button></div></form>
  </section>
  {afterComments}
  <section className="activity-section" aria-label="Linked tasks">
    <h3>Linked tasks</h3>
    {data.links.map((link) => {
      const other = link.outwardIssue || link.inwardIssue;
      const cached = tasks.find((row) => row.jiraKey === other?.key);
      const jiraUrl = cached?.jiraUrl || (task.jiraUrl && other && /^[A-Z][A-Z0-9_]*-\d+$/.test(other.key) ? new URL(`/browse/${other.key}`, task.jiraUrl).href : "");
      return <div className="attachment-entry" key={link.id}><div><span className="issue-links"><span>{link.outwardIssue ? link.type?.outward : link.type?.inward} ·</span>{other ? <JiraTaskLink jiraKey={other.key} onOpen={cached ? () => onOpenTask(cached.id) : undefined} disabled={busy} /> : null}{other ? <WebJiraLink jiraKey={other.key} href={jiraUrl} /> : null}</span><small>{other?.fields?.summary}{link.pending ? " · Pending sync" : ""}</small></div><button type="button" className="danger" disabled={busy} onClick={() => { if (window.confirm("Remove this issue link? The tasks themselves will be kept.")) void mutate("link-delete", { linkId: String(link.id), confirmDelete: true }); }}>Remove link</button></div>;
    })}
    {data.linkTypes.length ? <form onSubmit={(event) => { event.preventDefault(); const [typeId, direction] = relationship.split(":"); void mutate("link-add", { targetKey: cachedTarget || target.trim().toUpperCase(), typeId, direction }).then((saved) => { if (saved) { setTarget(""); setCachedTarget(""); } }); }}><div className="form-grid"><label>Relationship<select value={relationship} required disabled={busy} onChange={(event) => setRelationship(event.target.value)}><option value="">Choose…</option>{data.linkTypes.flatMap((type) => [<option key={`${type.id}:outward`} value={`${type.id}:outward`}>{type.outward}</option>, <option key={`${type.id}:inward`} value={`${type.id}:inward`}>{type.inward}</option>])}</select></label><label>Task to link<select value={cachedTarget} disabled={busy} onChange={(event) => setCachedTarget(event.target.value)}><option value="">Enter a Jira key…</option>{tasks.filter((row) => row.id !== task.id).map((row) => <option key={row.id} value={row.jiraKey}>{row.title}{row.jiraUrl ? ` (${row.jiraKey})` : " (pending sync)"}</option>)}</select></label></div>{!cachedTarget ? <label>Jira task key<input value={target} required disabled={busy} placeholder="e.g. KAN-2" onChange={(event) => setTarget(event.target.value)} /></label> : null}<button disabled={busy || (!cachedTarget && !target.trim()) || !relationship}>Link task</button></form> : <p className="muted">Link types have not been cached, or issue linking is unavailable in Jira.</p>}
  </section>
  {footer}
  </>;
}
