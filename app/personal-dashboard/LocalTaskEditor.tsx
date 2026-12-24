"use client";

import { useRef, useState, type FormEvent } from "react";
import { uiSettings } from "../../config/ui-settings.mjs";
import { COLUMNS, PRIORITY_OPTIONS, type Priority, type Status, type Task } from "../../lib/task-types";
import type { TaskArea as Area } from "../../lib/task-areas";
import type { TaskSchedule } from "../../lib/task-schedule.mjs";
import type { TaskTag } from "../../lib/task-tags";
import { ChoiceButtons } from "./ChoiceButtons";
import { ReminderField } from "./ReminderField";
import { TaskArea } from "./TaskArea";
import { TaskModal, localDateTime } from "./TaskModal";
import { TaskProgressSlider } from "./TaskProgress";
import { TaskScheduleField } from "./TaskScheduleField";
import { TaskTags } from "./TaskTags";
import { UndoNotice, type UndoAction } from "./UndoNotice";
import { WorkflowButtons } from "./WorkflowButtons";
import type { DetailPosition } from "./useDetailPosition";
import { useTaskAutosave } from "./useTaskAutosave";

type Changes = Partial<{ title: string; priority: Priority; status: Status; notifyAt: string | null; completionPercent: number } & TaskSchedule>;

function savedTaskSchedule(task: Task): TaskSchedule {
  return {
    scheduledFor: task.scheduledFor ?? null,
    scheduledTime: task.scheduledTime ?? null,
    durationMinutes: task.durationMinutes ?? null,
  };
}

type LocalTaskEditorProps = {
  task: Task;
  occurrenceLabel?: string;
  busy: boolean;
  position: DetailPosition;
  onTogglePosition: () => void;
  onClose: () => void;
  onSave: (changes: Changes) => Promise<boolean>;
  onDelete?: () => Promise<void>;
  undoMessage?: string;
  onUndo: UndoAction;
  areas: Area[];
  onSetArea: (id: string | null) => void;
  tags: TaskTag[];
  tagShortcutsEnabled: boolean;
  tagging: boolean;
  onSetTag: (id: string, assigned: boolean) => void;
};

export function LocalTaskEditor({
  task, occurrenceLabel, busy, position, onTogglePosition, onClose, onSave, onDelete, undoMessage, onUndo,
  areas, onSetArea, tags, tagShortcutsEnabled, tagging, onSetTag,
}: LocalTaskEditorProps) {
  const [name, setName] = useState(task.title);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [status, setStatus] = useState<Status>(task.status);
  const [completionPercent, setCompletionPercent] = useState(task.completionPercent ?? 0);
  const [notifyAt, setNotifyAt] = useState(localDateTime(task.notifyAt));
  const [schedule, setSchedule] = useState(() => savedTaskSchedule(task));
  const form = useRef<HTMLFormElement>(null);
  const [closing, setClosing] = useState(false);
  const [initialReminder, setInitialReminder] = useState(() => ({ local: localDateTime(task.notifyAt), raw: task.notifyAt }));
  const changes = { title: name.trim(), priority, status, completionPercent, notifyAt: notifyAt === initialReminder.local ? initialReminder.raw : notifyAt ? new Date(notifyAt).toISOString() : null };
  const draft = { changes, schedule };
  const initial = useRef(draft);
  const changeKey = JSON.stringify(draft);
  const autosave = useTaskAutosave(changeKey, true, () => changeKey === JSON.stringify(initial.current) ? null : draft, async (snapshot) => {
    const fieldsChanged = JSON.stringify(snapshot.changes) !== JSON.stringify(initial.current.changes);
    const scheduleChanged = JSON.stringify(snapshot.schedule) !== JSON.stringify(initial.current.schedule);
    const progress = snapshot.changes.completionPercent === initial.current.changes.completionPercent ? undefined : snapshot.changes.completionPercent;
    if (!form.current?.checkValidity() || !snapshot.changes.title || !await onSave({
      ...(fieldsChanged ? { ...snapshot.changes, completionPercent: progress } : {}),
      ...(scheduleChanged ? snapshot.schedule : {}),
    })) return false;
    initial.current = snapshot;
    return true;
  });
  async function undoWhileEditing() {
    if (!await autosave.flush()) return;
    const restored = (await onUndo())?.find((row) => row.id === task.id);
    if (!restored) return;
    const time = localDateTime(restored.notifyAt);
    const restoredSchedule = savedTaskSchedule(restored);
    initial.current = { changes: { ...changes, status: restored.status, notifyAt: restored.notifyAt }, schedule: restoredSchedule };
    setStatus(restored.status); setNotifyAt(time); setInitialReminder({ local: time, raw: restored.notifyAt });
    setSchedule(restoredSchedule);
  }
  async function leave() {
    if (closing) return;
    setClosing(true);
    try {
      if (await autosave.flush()) onClose();
      else form.current?.reportValidity();
    } finally {
      setClosing(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void leave();
  }

  const fieldsBusy = busy && autosave.state !== "saving";
  const formId = `local-task-${task.id}`;
  const saveMessage = {
    saving: "Saving…",
    error: "Not saved · check required fields",
    unsaved: "Unsaved changes",
    saved: "Changes saved automatically",
  }[autosave.state];

  return <TaskModal position={position} onTogglePosition={onTogglePosition} title="Local task details"
    onClose={() => void leave()} busy={closing || fieldsBusy}>
    {occurrenceLabel ? <p className="jira-context">Selected occurrence · {occurrenceLabel}</p> : null}
    {undoMessage ? <UndoNotice message={undoMessage} busy={busy || closing} onUndo={undoWhileEditing} /> : null}
    <form ref={form} id={formId} onSubmit={submit}>
      <div className="task-overview">
        <TaskProgressSlider value={completionPercent} onCommit={setCompletionPercent} disabled={closing || fieldsBusy} />
        <TaskArea areas={areas} value={task.areaId} disabled={busy} onChange={onSetArea} />
      </div>
      <fieldset disabled={fieldsBusy}>
        <label>Title<input autoFocus required maxLength={300} value={name} onChange={(event) => setName(event.target.value)} /></label>
      </fieldset>
      {tags.length ? <div className="standalone-task-tags">
        <TaskTags tags={tags} selected={(task.tags || []).map((tag) => tag.id)}
          shortcutsEnabled={tagShortcutsEnabled} disabled={tagging} onChange={onSetTag} />
      </div> : null}
      <fieldset disabled={fieldsBusy}>
        <WorkflowButtons options={[...COLUMNS.map((column) => ({ id: column.id, name: column.label })), { id: "done", name: "Done" }]}
          value={status} disabled={busy} onChange={(value) => { setStatus(value as Status); if (value === "done") setNotifyAt(""); }} />
        <ChoiceButtons label="Priority" order={uiSettings.priorityOrder} value={String(priority === 1 ? 2 : priority)} disabled={busy}
          onChange={(value) => setPriority(Number(value) as Priority)} options={PRIORITY_OPTIONS} />
        <TaskScheduleField value={schedule} onChange={setSchedule} disabled={closing || task.archived} />
        <ReminderField value={status === "done" ? "" : notifyAt} onChange={setNotifyAt}
          fired={Boolean(task.notifyFired && task.notifyAt && localDateTime(task.notifyAt) === notifyAt)} disabled={busy || status === "done"} />
      </fieldset>
    </form>
    <div className="form-actions">
      <span className={`save-status save-${autosave.state}`} role="status">{saveMessage}</span>
      <button className="primary" type="submit" form={formId} disabled={closing}>{autosave.state === "error" ? "Retry save" : "Done"}</button>
    </div>
    {onDelete ? <section className="delete-task-section">
      <button className="danger" type="button" disabled={busy} onClick={() => void onDelete()}>Delete task</button>
    </section> : null}
  </TaskModal>;
}
