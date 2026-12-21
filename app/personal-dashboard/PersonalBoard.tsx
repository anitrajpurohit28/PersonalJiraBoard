"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { settings, storageNamespace } from "../../config/settings.mjs";
import { orderNamedOptions, uiSettings } from "../../config/ui-settings.mjs";
import { COLUMNS, PRIORITY_OPTIONS, type Priority, type Status, type Task, type JiraSession } from "../../lib/task-types";
import { JiraConnection, JiraTaskEditor } from "./JiraTaskEditor";
import { TaskModal as Modal, localDateTime } from "./TaskModal";
import { requestJson } from "./api";
import { SyncQueuePanel } from "./SyncQueuePanel";
import { TaskGroupCard } from "./TaskGroupCard";
import { TodaySections, type TodayPlacementForTask } from "./TodaySections";
import { TaskContextMenu, type TaskMenuTarget } from "./TaskContextMenu";
import { groupBoardTasks, filterTaskGroups, sortTaskGroups, orderSubtasks, selectableGroupTasks, isTaskOverdue, localDay, sortTodayGroups, type BoardFilters, type TaskGroup, type TodaySection } from "../../lib/board-tasks";
import { useDetailPosition, type DetailPosition } from "./useDetailPosition";
import { useBoardSort } from "./useBoardSort";
import { useCollapsedSubtasks } from "./useCollapsedSubtasks";
import { moveTaskBefore } from "../../lib/task-order";
import { WorkflowButtons } from "./WorkflowButtons";
import { ChoiceButtons } from "./ChoiceButtons";
import { useTaskAutosave } from "./useTaskAutosave";
import { ReminderField } from "./ReminderField";
import { TaskTags } from "./TaskTags";
import { TagManager } from "./TagManager";
import { TagFilters } from "./TagFilters";
import { TaskCompletionReports } from "./TaskCompletionReports";
import { useTaskSounds } from "./useTaskSounds";
import { AppUpdates } from "./AppUpdates";
import { ThemeToggle } from "./ThemeToggle";
import { AreaSwitcher } from "./AreaSwitcher";
import { AreaManager } from "./AreaManager";
import { TaskArea } from "./TaskArea";
import { TaskProgressSlider } from "./TaskProgress";
import type { TaskArea as Area, AreaSyncInfo } from "../../lib/task-areas";
import type { TaskTag } from "../../lib/task-tags";
import { pendingAreaCounts, countTasksByLevel, taskCountLabel } from "../../lib/board-summary";
import { completedTaskMonths, completionDay } from "../../lib/completion-report";
import { reminderKey, remindersToFire } from "../../lib/task-reminders";
import { boardSyncStatus } from "../../lib/board-sync";
import { BOARD_UNDO_MS, type BoardUndo } from "../../lib/board-undo.mjs";
import { UndoNotice, type UndoAction } from "./UndoNotice";

type Changes = { title: string; priority: Priority; status: Status; notifyAt: string | null; completionPercent?: number };
type UndoFeedback = { message: string; previousSort?: string };
type BoardActionResult = { undo?: BoardUndo; warning?: string };
const newUndo = (): BoardUndo => ({ id: crypto.randomUUID(), expiresAt: Date.now() + BOARD_UNDO_MS });

async function fetchTasks(): Promise<Task[]> {
  const [active, done] = await Promise.all([requestJson("/api/tasks?view=active"), requestJson("/api/tasks?view=done")]);
  return [...active.tasks, ...done.tasks];
}

export default function PersonalBoard() {
  const [detailPosition, toggleDetailPosition] = useDetailPosition();
  const searchInput = useRef<HTMLInputElement>(null);
  const boardTools = useRef<HTMLElement>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tags, setTags] = useState<TaskTag[]>([]);
  const [showTags, setShowTags] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [areas, setAreas] = useState<Area[]>([]);
  const [areaSync, setAreaSync] = useState<AreaSyncInfo | undefined>();
  const [areaId, setAreaId] = useState("");
  const [showAreas, setShowAreas] = useState(false);
  const [areaOrderSaving,setAreaOrderSaving]=useState(false);
  const areaOrderWrite=useRef(0),areaOrderBusy=useRef(false);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [taggingId, setTaggingId] = useState<number | null>(null);
  const tagWrites = useRef<Promise<void>>(Promise.resolve());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const sounds = useTaskSounds(tasks, loading);
  const mutationInFlight = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [view, setView] = useState<BoardFilters["view"]>("active");
  const [today, setToday] = useState(localDay);
  const [source, setSource] = useState<"all" | "jira" | "manual">("all");
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState("all");
  const [sort, setSort] = useBoardSort();
  const [collapsedSubtasks, setSubtasksCollapsed] = useCollapsedSubtasks();
  const [expandedCompletedSubtasks, setExpandedCompletedSubtasks] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [taskMenu, setTaskMenu] = useState<TaskMenuTarget | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [parentTaskId, setParentTaskId] = useState<number | null>(null);
  const [queueTarget, setQueueTarget] = useState<string | null>(null);
  const [syncError, setSyncError] = useState("");
  const seenRevision = useRef(-1);
  const [session, setSession] = useState<JiraSession | null>(null);
  const [showConnection, setShowConnection] = useState(false);
  const [connectingBusy, setConnectingBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [undoAction, setUndoAction] = useState<(BoardUndo & UndoFeedback) | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const syncInFlight = useRef<Promise<void> | null>(null);
  const remindersInFlight = useRef(new Set<string>());

  const refresh = useCallback(async (onTasks?: (next: Task[]) => void) => {
    const orderWrite=areaOrderWrite.current;
    const [catalog, tagCatalog] = await Promise.all([requestJson("/api/areas"), requestJson("/api/tags")]);
    const next = await fetchTasks();
    setTasks(next); if(orderWrite===areaOrderWrite.current&&!areaOrderBusy.current)setAreas(catalog.areas); setAreaSync(catalog.sync); setTags(tagCatalog.tags);
    setTagIds((current) => current.filter((id) => tagCatalog.tags.some((tag: TaskTag) => tag.id === id)));
    setAreaId((current) => catalog.areas.some((area: Area) => area.id === current) ? current : "");
    onTasks?.(next);
  }, []);

  useEffect(() => {
    if (!undoAction) return;
    const timer = window.setTimeout(() => setUndoAction((current) => current?.id === undoAction.id ? null : current), undoAction.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [undoAction]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([requestJson("/api/tags"), requestJson("/api/areas")]).then(async ([catalog, areaCatalog]) => { const next = await fetchTasks(); if (!cancelled) {
      let savedArea = "";
      try { savedArea = localStorage.getItem(`${storageNamespace}-area`) || ""; } catch { /* Private browsing can disable saved preferences. */ }
      setAreaId(areaCatalog.areas.some((area: Area) => area.id === savedArea) ? savedArea : "");
      setTasks(next); setTags(catalog.tags); setAreas(areaCatalog.areas); setAreaSync(areaCatalog.sync);
    } })
      .catch((error) => { if (!cancelled) setError(error.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const sync = useCallback(async (force = false, retryPending = false) => {
    const inFlight = syncInFlight.current;
    if (inFlight) {
      if (!force && !retryPending) return;
      await inFlight;
      if (syncInFlight.current) return;
    }
    if (force) setSyncing(true);
    syncInFlight.current = (async () => {
      try {
        const result = await requestJson("/api/jira/sync", { method: "POST", body: JSON.stringify({ refresh: force, retryPending }) });
        await refresh();
        seenRevision.current = result.queue?.revision ?? seenRevision.current;
        setSession((current) => current && result.queue && result.queue.revision >= (current.queue?.revision ?? -1) ? { ...current, queue: result.queue } : current);
        setSyncError(force && !result.connected ? result.connectionError || result.message || "Unable to reach Jira." : "");
        if (force && result.connected) setMessage(result.queue?.attention ? "Jira synced. Some changes need attention." : "Jira sync complete.");
      } catch (error) {
        // The session endpoint remains authoritative for the connection.
        setSyncError(error instanceof Error ? error.message : "Unable to sync tasks. Your changes remain saved on this device.");
      }
    })().finally(() => { syncInFlight.current = null; if (force) setSyncing(false); });
    await syncInFlight.current;
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const next = await requestJson("/api/jira/session");
        if (cancelled) return;
        // WebView2/Windows connectivity hints can disagree with working Jira requests.
        setSession(next);
        if (next.availableOffline && next.queue?.revision !== seenRevision.current) void sync();
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unable to check the Jira service.";
        if (!cancelled) setSession((current) => ({ ...current, connected: false, phase: "unavailable", connectionError: detail, message: detail }));
      }
    }
    void check();
    const timer = window.setInterval(check, 2500);
    const recheck = () => { void check(); };
    window.addEventListener("offline", recheck);
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener("offline", recheck); };
  }, [sync]);

  useEffect(() => {
    const online = () => { if (session?.queue?.pending && !session.paused) void sync(false, true); };
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); };
  }, [session?.queue?.pending, session?.paused, sync]);

  useEffect(() => {
    async function fireReminders() {
      for (const task of remindersToFire(tasks)) {
        const key = reminderKey(task);
        if (remindersInFlight.current.has(key)) continue;
        remindersInFlight.current.add(key);
        try {
          const result = await requestJson(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ notifyFired: true, expectedNotifyAt: task.notifyAt }) });
          if (result.fired) {
            sounds.play("reminder");
            setMessage(`Reminder: ${task.title}`);
            try { if ("Notification" in window && Notification.permission === "granted") new Notification("Task reminder", { body: task.title }); } catch { /* Native banners may be unavailable; the in-app alert and alarm still work. */ }
          }
          await refresh();
        } catch { /* Retry locally on the next check; the saved reminder is untouched. */ }
        finally { remindersInFlight.current.delete(key); }
      }
    }
    void fireReminders();
    const timer = window.setInterval(fireReminders, 5000);
    return () => window.clearInterval(timer);
  }, [tasks, refresh, sounds]);

  useEffect(() => {
    const handleBoardShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      const typing = event.target instanceof HTMLElement && Boolean(event.target.closest("input,textarea,select,[contenteditable=true]"));
      const key = event.key.toLowerCase();
      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && /^[a-z]$/.test(key) && (key !== "a" || !typing)) {
        const button = boardTools.current?.querySelector<HTMLButtonElement>(`button[aria-keyshortcuts="Control+${key.toUpperCase()}"]`);
        if (button && !button.disabled) {
          event.preventDefault();
          if (!event.repeat) button.click();
          return;
        }
      }
      if (((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") || (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey)) {
        event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select();
      }
    };
    window.addEventListener("keydown", handleBoardShortcut); return () => window.removeEventListener("keydown", handleBoardShortcut);
  }, []);

  useEffect(() => {
    let timer: number;
    function updateDay() {
      const now = new Date();
      setToday(localDay(now));
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      window.clearTimeout(timer);
      timer = window.setTimeout(updateDay, Math.min(60_000, midnight - now.getTime()));
    }
    updateDay();
    window.addEventListener("focus", updateDay);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", updateDay); };
  }, []);

  const displayTask = (group: TaskGroup) => group.parent || group.matches[0];
  const allGroups = groupBoardTasks(tasks);
  const filters = { source, priority, state: "all", query, tagIds, areaId };
  const activeGroups = filterTaskGroups(allGroups, { ...filters, view: "active" }, today);
  const doneGroups = filterTaskGroups(allGroups, { ...filters, view: "done" }, today);
  const todayGroups = filterTaskGroups(allGroups, { ...filters, view: "today" }, today);
  const groups = view === "today" ? sortTodayGroups(todayGroups, sort, today)
    : sortTaskGroups(view === "active" ? activeGroups : view === "done" ? doneGroups : filterTaskGroups(allGroups, { ...filters, view }, today), sort, today);
  const areaCounts = pendingAreaCounts(tasks);
  const collapseKey = (group: TaskGroup) => group.parent ? String(group.parent.id) : group.key;
  const areaView = view === "active" || view === "done";
  const filterSubtasks = !areaView || tagIds.length > 0;
  const collapsibleGroups = groups.filter((group) => group.children.some((child) => !filterSubtasks || group.matches.some((match) => match.id === child.id)));
  const allSubtasksCollapsed = collapsibleGroups.length > 0 && collapsibleGroups.every((group) => collapsedSubtasks.has(collapseKey(group)));
  const visible = groups.flatMap((group) => selectableGroupTasks(group, expandedCompletedSubtasks.has(collapseKey(group)) && !collapsedSubtasks.has(collapseKey(group))));
  const countEntries = (rows: TaskGroup[]) => countTasksByLevel(rows.flatMap((group) => selectableGroupTasks(group, expandedCompletedSubtasks.has(collapseKey(group)) && !collapsedSubtasks.has(collapseKey(group)))));
  const activeCount = countEntries(activeGroups), todayCount = countEntries(todayGroups);
  const currentMonth = today.slice(0, 7);
  const doneCount = useMemo(() => countTasksByLevel(tasks.filter((task) => (
    task.archived && (task.areaId ?? "") === areaId && completionDay(task.completedAt)?.slice(0, 7) === currentMonth
  ))), [tasks, areaId, currentMonth]);
  const completedMonths = view === "done" ? completedTaskMonths(groups) : [];
  const checkedVisible = visible.filter((task) => checked.has(task.id));
  if (checkedVisible.length !== checked.size) setChecked(new Set(checkedVisible.map((task) => task.id)));
  const allChecked = visible.length > 0 && checkedVisible.length === visible.length;
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = checkedVisible.length > 0 && !allChecked; }, [checkedVisible.length, allChecked]);
  const selected = tasks.find((task) => task.id === selectedId);
  const currentAreaName = areas.find((area) => area.id === areaId)?.name || "Unassigned";
  const reminderCount = tasks.filter((task) => !task.archived && task.notifyAt).length;
  const overdueCount = tasks.filter((task) => isTaskOverdue(task, today)).length;
  function resetFilters() { setQuery(""); setPriority("all"); setSource("all"); setTagIds([]); setSort("priority"); }
  const connecting = session?.phase === "connecting";
  const available = Boolean(session?.connected || session?.availableOffline);
  const syncStatus = boardSyncStatus(session, syncing, syncError);
  const parentTask = tasks.find((task) => task.id === parentTaskId);
  type DisplayColumn = { id: string; label: string; jiraStatuses?: string[]; localStatus?: string; legacy?: boolean };
  let displayColumns: DisplayColumn[];
  if (source === "manual") displayColumns = COLUMNS.map((column) => ({ ...column, localStatus: column.id }));
  else {
    displayColumns = orderNamedOptions(session?.metadata?.columns || [], uiSettings.statusOrder).filter((column) => !column.done).map((column) => ({ id: column.id, label: column.name, jiraStatuses: column.statuses.map((status) => status.id) }));
    const mapped = new Set(displayColumns.flatMap((column) => column.jiraStatuses || []));
    for (const task of groups.map(displayTask).filter((task) => task.source === "jira")) {
      const state = task.jiraStatusId || task.state || "pending";
      if (!mapped.has(state)) { mapped.add(state); displayColumns.push({ id: `unmapped-${state}`, label: task.state || "Sync pending", jiraStatuses: [state] }); }
    }
    if (visible.some((task) => task.source === "manual")) displayColumns.push({ id: "legacy", label: "Local tasks", legacy: true });
  }

  function showUndo(result: BoardActionResult | void, feedback: UndoFeedback) {
    if (result?.undo) setUndoAction({ ...result.undo, ...feedback });
  }

  async function mutate(work: (notice: (result: BoardActionResult) => void) => Promise<BoardActionResult | void>, feedback?: UndoFeedback, onTasks?: (next: Task[]) => void) {
    if (mutationInFlight.current) return false;
    mutationInFlight.current = true;
    setBusy(true); setMessage("");
    const notice = (result: BoardActionResult | void) => { if (feedback) showUndo(result, feedback); };
    try {
      const result = await work(notice);
      notice(result);
      await refresh(onTasks);
      setError("");
      if (result?.warning) setMessage(result.warning);
      return true;
    }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to save."); return false; }
    finally { mutationInFlight.current = false; setBusy(false); }
  }

  async function runUndo() {
    if (!undoAction) return null;
    let updated: Task[] | null = null;
    const success = await mutate(async () => {
      const { id, expiresAt, previousSort } = undoAction;
      const result = await requestJson("/api/tasks/undo", { method: "POST", body: JSON.stringify({ id, expiresAt }) });
      setUndoAction((current) => current?.id === id ? null : current);
      if (previousSort && sort === "manual") setSort(previousSort);
      return { warning: result.warning || "Action undone." };
    }, undefined, (next) => { updated = next; });
    return success ? updated : null;
  }

  function chooseArea(id: string) {
    setAreaId(id);
    if (areaView) { setQuery(""); setTagIds([]); setPriority("all"); setSource("all"); setChecked(new Set()); }
    try { localStorage.setItem(`${storageNamespace}-area`, id); } catch { /* Preferences are optional. */ }
  }
  async function reorderAreas(ids:string[]){
    if(areaOrderBusy.current)return;
    areaOrderBusy.current=true;areaOrderWrite.current++;setAreaOrderSaving(true);
    try{const result=await requestJson("/api/areas/order",{method:"PUT",body:JSON.stringify({ids})});setAreas(result.areas);setError("");}
    catch(error){setError(error instanceof Error?error.message:"Unable to save area order.");}
    finally{areaOrderWrite.current++;areaOrderBusy.current=false;setAreaOrderSaving(false);}
  }
  async function moveTasksToArea(ids: number[], id: string | null) {
    const destination = areas.find((area) => area.id === id)?.name || "Unassigned";
    await mutate(async () => {
      const result = await requestJson("/api/tasks/area", { method: "PUT", body: JSON.stringify({ ids, areaId: id, undo: newUndo() }) });
      setChecked(new Set());
      if (!result.undo) setMessage(`Moved to ${destination}. Subtasks stay with their parent.`);
      return result;
    }, { message: `Moved to ${destination}.` });
  }
  async function tagsChanged() {
    const next = await requestJson("/api/tags");
    setTags(next.tags);
    setTagIds((current) => current.filter((id) => next.tags.some((tag: TaskTag) => tag.id === id)));
    await refresh();
  }
  function toggleTagFilter(id: string) {
    setTagIds((current) => current.includes(id) ? current.filter((tagId) => tagId !== id) : [...current, id]);
  }
  async function setTaskTag(task: Task, id: string, assigned: boolean) {
    // Keep tag updates in order so each response reflects the saved catalog.
    tagWrites.current = tagWrites.current.then(async () => {
      setTaggingId(task.id);
      try {
        const result = await requestJson(`/api/tasks/${task.id}/tags`, { method: "PUT", body: JSON.stringify({ tagId: id, assigned }) });
        setTasks((current) => current.map((row) => row.id === task.id ? { ...row, tags: result.tags } : row));
        setError("");
      } catch (error) { setError(error instanceof Error ? error.message : "Unable to save tag."); }
      finally { setTaggingId(null); }
    });
    await tagWrites.current;
  }

  async function connect(token = "", remember = false) {
    setConnectingBusy(true);
    try { setError(""); const next = await requestJson("/api/jira/session", { method: "POST", body: JSON.stringify({ action: "connect", apiToken: token || undefined, remember }) }); setSession(next); if (!next.connected) throw new Error(next.connectionError || next.message || "Jira did not connect. Check your account, token and network, then try again."); setShowConnection(false); seenRevision.current = -1; void sync(true); }
    catch (error) { setQueueTarget(null); setShowConnection(true); setError(error instanceof Error ? error.message : "Unable to connect."); }
    finally { setConnectingBusy(false); }
  }

  function reconnect() {
    if (session?.hasCredential && session.phase !== "error") void connect();
    else { setQueueTarget(null); setError(""); setShowConnection(true); }
  }

  async function pauseSync() {
    setConnectingBusy(true);
    try {
      const next = await requestJson("/api/jira/session", { method: "POST", body: JSON.stringify({ action: "disconnect" }) });
      setSession(next); setSyncError("");
    } catch (error) { setSyncError(error instanceof Error ? error.message : "Unable to pause Jira sync."); }
    finally { setConnectingBusy(false); }
  }

  function toggleCompletedSubtasks(key: string) {
    setExpandedCompletedSubtasks((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }
  function toggle(id: number) {
    setChecked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function bulk(action: "done" | "delete") {
    const ids = checkedVisible.map((task) => task.id);
    if (!ids.length || mutationInFlight.current) return;
    const jiraCount = checkedVisible.filter((task) => task.source === "jira").length;
    if (action === "delete" && !window.confirm(`Permanently delete ${ids.length} selected ${ids.length === 1 ? "task" : "tasks"}${jiraCount ? `, including ${jiraCount} Jira ${jiraCount === 1 ? "issue" : "issues"} from Jira` : ""}, and their private notes? This cannot be undone. Unselected subtasks will not be deleted.`)) return;
    mutationInFlight.current = true; setBusy(true);
    try {
      const result = await requestJson("/api/tasks/bulk", { method: "POST", body: JSON.stringify({ action, ids, confirmDelete: action === "delete", undo: action === "done" ? newUndo() : undefined }) });
      const succeeded = new Set<number>(result.succeededIds);
      showUndo(result, { message: `${succeeded.size} ${succeeded.size === 1 ? "task" : "tasks"} marked Done.` });
      setChecked(new Set(ids.filter((id) => !succeeded.has(id))));
      if (selectedId !== null && succeeded.has(selectedId)) setSelectedId(null);
      await refresh();
      if (!result.undo) setMessage(`${succeeded.size} ${succeeded.size === 1 ? "task" : "tasks"} ${action === "done" ? "marked done" : "removed"}${result.pending ? " · Saved for sync" : ""}.`);
      setError(result.failed.length ? result.failed.map((item: { key: string; error: string }) => `${item.key}: ${item.error}`).join(" ") : "");
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to update Jira."); }
    finally { mutationInFlight.current = false; setBusy(false); }
  }

  function movePayload(task: Task, status: string) {
    return task.source === "jira" ? { ...(status === "done" || status === "restore" ? { action: status } : { targetColumnId: status }), expectedUpdatedAt: task.jiraUpdatedAt } : { status: status === "restore" ? "now" : status };
  }
  async function move(task: Task, status: string) {
    await updateTask(task, movePayload(task, status));
  }
  function planToday(task: Task, scheduledFor: string | null) {
    return mutate(() => requestJson(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ scheduledFor, undo: newUndo() }) }),
      { message: scheduledFor ? "Task added to Today." : "Today plan cleared." });
  }
  function moveToTodaySection(task: Task, section: TodaySection) {
    return updateTask(task, { todaySection: section });
  }
  function updateTask(task: Task, payload: Record<string, unknown>) {
    const workflow = payload.targetStatusId || payload.targetColumnId || payload.action || (payload.status && payload.status !== task.status);
    const done = payload.action === "done" || payload.status === "done";
    return mutate(() => requestJson(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ ...payload, undo: workflow ? newUndo() : undefined }) }),
      workflow ? { message: done ? "Task marked Done." : "Task status changed." } : undefined);
  }
  function inColumn(group: TaskGroup, column: DisplayColumn) {
    const task = displayTask(group);
    return column.jiraStatuses ? task.source === "jira" && column.jiraStatuses.includes(task.jiraStatusId || task.state || "pending") : task.source === "manual" && (column.legacy || task.status === column.localStatus);
  }
  function allActiveGroups() {
    // Include filtered-out cards so dragging never shuffles hidden tasks.
    return sortTaskGroups(filterTaskGroups(groupBoardTasks(tasks), { view: "active", source: "all", priority: "all", state: "all", query: "", areaId }), sort);
  }
  function saveOrder(ids: number[], parentKey: string | null, undo: BoardUndo) {
    return requestJson("/api/tasks/reorder", { method: "POST", body: JSON.stringify({ ids, parentKey, undo }) });
  }
  async function drop(column: DisplayColumn, before?: number) {
    if (draggingId === null || busy || before === draggingId) return;
    const id = draggingId;
    setDraggingId(null);
    const task = tasks.find((task) => task.id === id);
    if (!task || task.parentKey) return;
    const ordered = allActiveGroups().filter((group) => group.parent);
    const currentGroup = ordered.find((group) => group.parent!.id === id);
    if (!currentGroup) return;
    const changingColumn = !inColumn(currentGroup, column);
    if (changingColumn && (task.source === "jira" ? !column.id.startsWith("jira-column-") : !column.localStatus)) return;
    const ids = ordered.map((group) => group.parent!.id);
    // A column-background drop appends after that column's last card.
    if (before === undefined) {
      const remaining = ordered.filter((group) => group.parent!.id !== id);
      const last = remaining.findLastIndex((group) => inColumn(group, column));
      before = last < 0 ? undefined : remaining[last + 1]?.parent?.id;
    }
    const next = moveTaskBefore(ids, id, before);
    const undo = newUndo();
    if (await mutate(async (notice) => {
      if (changingColumn) notice(await requestJson(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ ...movePayload(task, task.source === "jira" ? column.id : column.localStatus!), undo }) }));
      return saveOrder(next, null, undo);
    }, { message: "Task moved.", previousSort: sort })) setSort("manual");
  }
  async function dropSubtask(parentKey: string, before?: number) {
    if (draggingId === null || busy || before === draggingId) return;
    const id = draggingId;
    setDraggingId(null);
    if (tasks.find((task) => task.id === id)?.parentKey !== parentKey) return;
    const ids = orderSubtasks(tasks.filter((task) => task.parentKey === parentKey)).map((task) => task.id);
    if (before !== undefined && !ids.includes(before)) return;
    const undo = newUndo();
    if (await mutate(async (notice) => {
      const roots = allActiveGroups().flatMap((group) => group.parent ? [group.parent.id] : []);
      if (roots.length) notice(await saveOrder(roots, null, undo));
      return saveOrder(moveTaskBefore(ids, id, before), parentKey, undo);
    }, { message: "Subtask moved.", previousSort: sort })) setSort("manual");
  }

  async function enableNotifications() {
    if (!("Notification" in window)) { setMessage("This browser does not support desktop notifications. Reminders will appear here."); return; }
    const permission = await Notification.requestPermission();
    setMessage(permission === "granted" ? "Desktop reminders enabled." : "Reminders will appear in the app.");
    localStorage.setItem(`${storageNamespace}-notifications`, permission);
  }

  function openTaskMenu(task: Task, event: React.MouseEvent<HTMLElement>) {
    if (busy) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    setTaskMenu({ taskId: task.id, x: event.clientX || bounds.left + 20, y: event.clientY || bounds.top + 20, origin: event.target instanceof HTMLElement ? event.target : event.currentTarget });
  }
  const menuTask = taskMenu ? tasks.find((task) => task.id === taskMenu.taskId) : undefined;
  const todayAreaNames = view === "today" ? new Map(areas.map((area) => [area.id, area.name])) : undefined;
  const renderListGroup = (group: TaskGroup, placement?: TodayPlacementForTask) => <TaskGroupCard key={group.key} group={group} onContextMenu={openTaskMenu} onSyncAttention={(task) => setQueueTarget(task.jiraKey)} filterSubtasks={filterSubtasks} today={view === "today" ? today : undefined} todayAreaNames={todayAreaNames} todayPlacement={placement} onTagFilter={toggleTagFilter} completedSubtasksExpanded={expandedCompletedSubtasks.has(collapseKey(group))} onToggleCompletedSubtasks={() => toggleCompletedSubtasks(collapseKey(group))} subtasksCollapsed={collapsedSubtasks.has(collapseKey(group))} onToggleSubtasks={() => setSubtasksCollapsed([collapseKey(group)], !collapsedSubtasks.has(collapseKey(group)))} checked={checked} selectedId={selectedId} disabled={busy} onToggle={toggle} onOpen={(id) => { setError(""); setSelectedId(id); }} onMove={(task) => void move(task, task.archived ? "restore" : "done")} />;
  return (
    <main className="personal-app">
      <header className="board-header">
        <div className="board-identity">
          <span className="board-logo" aria-hidden="true" />
          <div>
            <h1>PersonalJiraBoard</h1>
            <p className="board-account">{session?.account || settings.email}</p>
          </div>
        </div>
        <div className="board-area-bar">
          <AreaSwitcher onReorder={reorderAreas} saving={areaOrderSaving} areas={areas} counts={areaCounts} managed={areaSync?.managed} value={areaView ? areaId : null} onChange={chooseArea} onManage={() => setShowAreas(true)} />
        </div>
      </header>

      <div className="board-layout">
        <aside className="board-sidebar" aria-label="Board sidebar">
          <nav ref={boardTools} className="board-tools" aria-label="Board tools">
            <button type="button" className="primary sidebar-create" aria-keyshortcuts="Control+N" disabled={!available || busy} title={!available ? "Connect Jira once to cache your task fields" : "New task (Ctrl+N)"} onClick={() => { setError(""); setParentTaskId(null); setShowNew(true); }}>
              <span className="sidebar-plus" aria-hidden="true">+</span> <span>New task <span aria-hidden="true">(n)</span></span>
            </button>
            <button type="button" className="view-filter" aria-keyshortcuts="Control+T" aria-pressed={view === "today"} onClick={() => setView("today")} title="Today (Ctrl+T) · Fired reminders, overdue tasks, and tasks due or planned for today across all areas."><span>Today <span aria-hidden="true">(t)</span></span> <span className="sidebar-count">{taskCountLabel(todayCount)}</span></button>
            <div className="sidebar-views" role="group" aria-label="Task views for the selected area">
              <button type="button" aria-keyshortcuts="Control+A" aria-pressed={view === "active"} onClick={() => setView("active")} title="Active (Ctrl+A) · Main tasks – subtasks"><span>Active <span aria-hidden="true">(a)</span></span> <span className="sidebar-count">{taskCountLabel(activeCount)}</span></button>
              <button type="button" aria-keyshortcuts="Control+D" aria-pressed={view === "done"} onClick={() => setView("done")} title="Done (Ctrl+D) · Completed this month in the selected area. Main tasks – subtasks."><span>Done <span aria-hidden="true">(d)</span></span> <span className="sidebar-count">{taskCountLabel(doneCount)}</span></button>
            </div>
            <button type="button" className="sidebar-reports" aria-keyshortcuts="Control+R" aria-haspopup="dialog" title="Reports (Ctrl+R)" disabled={loading} onClick={() => setShowReports(true)}><span>Reports <span aria-hidden="true">(r)</span></span></button>
            <button type="button" className="view-filter" aria-pressed={view === "reminders"} onClick={() => { resetFilters(); setView(view === "reminders" ? "active" : "reminders"); }} title="Show tasks with reminders across all areas">Reminders <span className="sidebar-count">({reminderCount})</span></button>
            <button type="button" className="view-filter" aria-pressed={view === "overdue"} onClick={() => { resetFilters(); setView(view === "overdue" ? "active" : "overdue"); }} title="Show overdue tasks across all areas">Overdue <span className="sidebar-count">({overdueCount})</span></button>
            <button type="button" onClick={toggleDetailPosition} aria-label={`Open task details in ${detailPosition === "right" ? "the center" : "the right side"}`} title="Remembered on this device">Details: {detailPosition === "right" ? "Right" : "Center"}</button>
            <ThemeToggle />
            <button type="button" onClick={() => setShowTags(true)}>Tags</button>
            <button type="button" className={`connection ${syncStatus.tone}`} aria-haspopup="dialog" aria-label={`Jira sync · ${syncStatus.label}`} aria-busy={syncing || connecting || connectingBusy} title="Open Jira sync details" disabled={session === null} onClick={() => { if (!available && session?.phase === "disconnected") reconnect(); else setQueueTarget(""); }}>
              <span className="sidebar-sync-dot" aria-hidden="true" />
              <span className="sidebar-sync-label">Jira sync <small aria-live="polite">{syncStatus.label}</small></span>
            </button>
            <AppUpdates />
          </nav>
        </aside>

        <div className="board-content">
          <section className={`board-controls${tags.length ? " has-tags" : ""}`} aria-label="Board controls">
            <div className="toolbar-search">
              <div className="board-search"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg><input id="board-search" ref={searchInput} type="search" className="search" placeholder="Search tasks…" aria-label="Search tasks" aria-describedby="search-help" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setQuery(""); } }} />{query ? <button type="button" aria-label="Clear search" title="Clear search (Esc)" onClick={() => { setQuery(""); searchInput.current?.focus(); }}>×</button> : null}</div>
              {tasks.some((task) => task.source === "manual") ? <div className="segmented task-sources" aria-label="Task source">
                {([['all', 'All tasks'], ['jira', 'Jira'], ['manual', 'Local']] as const).map(([id, label]) => <button key={id} aria-pressed={source === id} onClick={() => setSource(id)}>{label}</button>)}
              </div> : null}
            </div>
            <div className="toolbar-priority"><ChoiceButtons compact label="Priority" order={["All", ...uiSettings.priorityOrder]} value={priority} onChange={setPriority} options={[{ id: "all", name: "All" }, { id: "high", name: "High" }, { id: "3", name: "Medium" }, { id: "4", name: "Low" }]} /></div>
            <div className="toolbar-sort" title="Click the selected sort again to return to your manual order. Fired reminders always come first."><ChoiceButtons compact label={sort === "manual" ? "Sort · Manual" : "Sort"} value={sort} onChange={(value) => setSort(value === sort ? "manual" : value)} options={[{ id: "priority", name: "Priority" }, { id: "oldest", name: "Days" }]} /></div>
            {tags.length ? <TagFilters tags={tags} selected={tagIds} onToggle={toggleTagFilter} onClear={() => setTagIds([])} shortcutsEnabled={selectedId === null && !showNew && !showTags && !showAreas && !showReports && !showConnection && queueTarget === null} /> : null}
          </section>

          {view === "reminders" || view === "overdue" ? <div className="notice filtered-view"><span>{view === "overdue" ? "Unfinished overdue tasks across all areas" : "Tasks with reminders across all areas"} · using the selected sort. Parent tasks and subtasks stay together.</span>{view === "reminders" ? <button onClick={() => void enableNotifications()}>Enable desktop notifications</button> : null}<button onClick={() => setView("active")}>Back to Active</button></div> : null}
          {!available && session?.message ? <p className="notice" role="status">{session.message}</p> : null}
          {error ? <div className="notice error" role="alert"><span>{error}</span><button onClick={() => setError("")}>Dismiss</button></div> : null}
          {message ? <div className="notice" role="status"><span>{message}</span><button onClick={() => setMessage("")}>Dismiss</button></div> : null}
          {undoAction && !selected && !showNew && queueTarget === null && !showAreas && !showTags && !showReports && !showConnection ? <UndoNotice message={undoAction.message} onUndo={runUndo} busy={busy} floating /> : null}

          <section className="bulk-bar" aria-label="Bulk task actions" aria-busy={busy}>
            <label><input ref={selectAll} type="checkbox" checked={allChecked} disabled={busy || loading || !visible.length} title="Select matching tasks; hidden completed subtasks are excluded" onChange={() => setChecked(allChecked ? new Set() : new Set(visible.map((task) => task.id)))} /> Select all ({visible.length})</label>
            <span className="task-count" role="status">{loading ? "Loading…" : `${groups.length} task ${groups.length === 1 ? "group" : "groups"}`}{query ? ` · ${visible.length} matches` : ""}</span>
            {collapsibleGroups.length ? <button className="subtasks-toggle-all" type="button" onClick={() => setSubtasksCollapsed(collapsibleGroups.map(collapseKey), !allSubtasksCollapsed)}>{allSubtasksCollapsed ? "Expand all subtasks" : "Collapse all subtasks"}</button> : null}
            {checked.size ? <div className="bulk-actions"><span className="selection-count" role="status">{checkedVisible.length} selected</span><button disabled={busy} onClick={() => setChecked(new Set())}>Clear</button><label className="bulk-area-move"><span className="sr-only">Move selected tasks to area</span><select aria-label="Move selected tasks to area" value="" disabled={busy} title="Moves selected tasks, their parent tasks and all subtasks" onChange={(event) => { if (event.target.value) void moveTasksToArea(checkedVisible.map((task) => task.id), event.target.value === "unassigned" ? null : event.target.value); }}><option value="" disabled>Move to area…</option><option value="unassigned">Unassigned</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>{view === "active" || view === "today" ? <button disabled={busy} onClick={() => void bulk("done")}>Mark selected done</button> : null}<button className="danger" disabled={busy} onClick={() => void bulk("delete")}>Delete selected</button></div> : null}
            <details className="search-help"><summary>Search help</summary><p id="search-help">Search by title, key, description, labels, notes, cached comments, or subtasks. Combine words, use &quot;exact phrases&quot; or -exclude. Filters: key:KAN2, tag:work, priority:high, status:&quot;In Progress&quot;, label:home, comment:&quot;follow up&quot;, due:overdue, has:comments, is:subtask. Cmd/Ctrl+F or / focuses search; Esc clears it.</p></details>
          </section>

          {!loading && !groups.length ? <p className="empty-state" role="status">{query || priority !== "all" || tagIds.length ? "No tasks match your search or filters. Try clearing them or switching Active / Done." : view === "overdue" ? "No overdue tasks." : view === "reminders" ? "No tasks have reminders set. Add a reminder in task details." : view === "done" ? "No completed tasks." : view === "today" ? "Nothing planned, due, or waiting for attention today across all areas." : `No active tasks in ${currentAreaName}.`}</p> : null}
          {loading ? <p className="empty-state" role="status">Loading tasks…</p> : view === "active" ? <section className="task-board" aria-label="Active tasks">{displayColumns.map((column) => {
            const rows = groups.filter((group) => inColumn(group, column));
            return <section className="task-column" key={column.id} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { event.preventDefault(); void drop(column); }}>
              <h2>{column.label}<span>{rows.length}</span></h2>
              {rows.map((group) => <TaskGroupCard key={group.key} group={group} onContextMenu={openTaskMenu} onSyncAttention={(task) => setQueueTarget(task.jiraKey)} filterSubtasks={tagIds.length > 0} onTagFilter={toggleTagFilter} completedSubtasksExpanded={expandedCompletedSubtasks.has(collapseKey(group))} onToggleCompletedSubtasks={() => toggleCompletedSubtasks(collapseKey(group))} subtasksCollapsed={collapsedSubtasks.has(collapseKey(group))} onToggleSubtasks={() => setSubtasksCollapsed([collapseKey(group)], !collapsedSubtasks.has(collapseKey(group)))} checked={checked} selectedId={selectedId} disabled={busy} onToggle={toggle} onOpen={(id) => { setError(""); setSelectedId(id); }} onMove={(task) => void move(task, task.archived ? "restore" : "done")} onDragStart={setDraggingId} onDragEnd={() => setDraggingId(null)} onSubtaskDrop={(before) => { if (!group.parent || tasks.find((task) => task.id === draggingId)?.parentKey !== group.parent.jiraKey) return false; void dropSubtask(group.parent.jiraKey, before); return true; }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void drop(column, group.parent?.id); }} />)}
              {!rows.length ? <p className="column-empty">No tasks</p> : null}
            </section>;
          })}</section> : view === "done" ? (
            <section className="done-months" aria-label="Completed tasks">
              {completedMonths.map((month) => {
                const headingId = `done-month-${month.key || "undated"}`;
                return <section className="done-month" key={month.key} aria-labelledby={headingId}>
                  <h2 id={headingId}>{month.label}<span title="Main tasks – subtasks">{taskCountLabel(countEntries(month.groups))}</span></h2>
                  <div className="done-list">{month.groups.map((group) => renderListGroup(group))}</div>
                </section>;
              })}
            </section>
          ) : view === "today" ? (
            <TodaySections groups={groups} day={today} disabled={busy} onMove={moveToTodaySection} renderCard={renderListGroup} />
          ) : <section className="done-list" aria-label={view === "overdue" ? "Overdue tasks" : "Tasks with reminders"}>{groups.map((group) => renderListGroup(group))}</section>}
        </div>
      </div>

      {showAreas ? <AreaManager areas={areas} sync={areaSync} onChanged={refresh} onClose={() => setShowAreas(false)} /> : null}
      {showTags ? <TagManager tags={tags} onChanged={tagsChanged} onClose={() => setShowTags(false)} /> : null}
      {showReports ? <TaskCompletionReports tasks={tasks} areas={areas} initialAreaId={areaId} today={today} onClose={() => setShowReports(false)} onOpenTask={(id) => { setShowReports(false); setError(""); setSelectedId(id); }} /> : null}
      {showConnection ? <JiraConnection session={session} busy={connectingBusy} error={error} onClose={() => setShowConnection(false)} onConnect={connect} /> : null}
      {queueTarget !== null ? <SyncQueuePanel session={session} status={syncStatus.label} syncError={syncError} targetKey={queueTarget} syncing={syncing || Boolean(session?.syncing)} busy={connecting || connectingBusy} onClose={() => setQueueTarget(null)} onChanged={sync} onConnect={reconnect} onPause={() => void pauseSync()} onSync={() => void sync(true)} /> : null}
      {taskMenu && menuTask ? <TaskContextMenu key={menuTask.id} target={taskMenu} task={menuTask} session={session} areas={areas} onClose={() => setTaskMenu(null)} onOpen={() => { setError(""); setSelectedId(menuTask.id); }} onAddSubtask={() => { setParentTaskId(menuTask.id); setShowNew(true); }} onMove={(status) => void move(menuTask, status)} today={today} onPlanToday={(day) => void planToday(menuTask, day)} onSetArea={(id) => void moveTasksToArea([menuTask.id], id)} onUpdate={(payload) => void updateTask(menuTask, payload)} onDelete={() => {
        if (window.confirm(`Delete “${menuTask.title}”${menuTask.source === "jira" ? " from Jira" : ""}? This cannot be undone after deletion syncs. Unselected subtasks will be kept.`)) void mutate(() => requestJson(`/api/tasks/${menuTask.id}`, { method: "DELETE", body: JSON.stringify({ confirmDelete: true }) }));
      }} /> : null}
      {showNew ? <JiraTaskEditor areas={areas} defaultAreaId={areaId || null} onManageAreas={() => setShowAreas(true)} onSetArea={(task, id) => void moveTasksToArea([task.id], id)} tags={tags} onManageTags={() => setShowTags(true)} tagShortcutsEnabled={!showTags && !showAreas} taggingId={taggingId} onSetTaskTag={(task, id, assigned) => void setTaskTag(task, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={parentTaskId ? `create-subtask:${parentTaskId}` : "create-task"} parentTask={parentTask} tasks={tasks} session={session} busy={busy} available={available} connected={Boolean(session?.connected)} serverError={error} onClose={() => { setShowNew(false); if (parentTaskId) setSelectedId(parentTaskId); setParentTaskId(null); }} onChanged={refresh} onSave={(payload) => mutate(async () => { const result = await requestJson("/api/tasks", { method: "POST", body: JSON.stringify(payload) }); setMessage(result.warning || (result.pending ? "Task saved on this device and queued for Jira sync." : `Created ${result.jiraKey} in Jira.`)); return result; })} /> : null}
      {selected?.source === "jira" ? <JiraTaskEditor areas={areas} defaultAreaId={areaId || null} onManageAreas={() => setShowAreas(true)} onSetArea={(task, id) => void moveTasksToArea([task.id], id)} tags={tags} onManageTags={() => setShowTags(true)} tagShortcutsEnabled={!showTags && !showAreas} taggingId={taggingId} onSetTaskTag={(task, id, assigned) => void setTaskTag(task, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={`edit:${selected.id}`} task={selected} tasks={tasks} session={session} busy={busy} available={available} connected={Boolean(session?.connected)} serverError={error} onClose={() => setSelectedId(null)} onChanged={refresh} onAddSubtask={(parent) => { setSelectedId(null); setParentTaskId(parent.id); setShowNew(true); }} onOpenTask={setSelectedId} onRenameSubtask={(child, title, baseSummary) => mutate(() => requestJson(`/api/tasks/${child.id}`, { method: "PATCH", body: JSON.stringify({ fields: { summary: title }, baseFields: { summary: baseSummary }, expectedUpdatedAt: child.jiraUpdatedAt }) }))} undoMessage={undoAction?.message} onUndo={runUndo} onSave={(payload) => updateTask(selected, payload)} onDelete={async () => { if (window.confirm(`Delete “${selected.title}” from Jira and remove its private notes when sync completes? This cannot be undone after Jira confirms deletion. Unselected subtasks will be kept.`) && await mutate(() => requestJson(`/api/tasks/${selected.id}`, { method: "DELETE", body: JSON.stringify({ confirmDelete: true }) }))) setSelectedId(null); }} /> : selected ? <TaskEditor areas={areas} onManageAreas={() => setShowAreas(true)} onSetArea={(id) => void moveTasksToArea([selected.id], id)} tags={tags} onManageTags={() => setShowTags(true)} tagShortcutsEnabled={!showTags && !showAreas} tagging={taggingId === selected.id} onSetTag={(id, assigned) => void setTaskTag(selected, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={`edit:${selected.id}`} task={selected} title="Local task details" busy={busy} onClose={() => setSelectedId(null)} undoMessage={undoAction?.message} onUndo={runUndo} onSave={(changes) => updateTask(selected, changes)} onDelete={async () => { if (window.confirm(`Delete “${selected.title}” and its notes? This cannot be undone.`) && await mutate(() => requestJson(`/api/tasks/${selected.id}`, { method: "DELETE" }))) setSelectedId(null); }} /> : null}
    </main>
  );
}

function TaskEditor({ task, title, busy, onClose, onSave, onDelete, position, onTogglePosition, tags, onManageTags, tagShortcutsEnabled, tagging, onSetTag, areas, onManageAreas, onSetArea, undoMessage, onUndo }: {
  areas: Area[]; onManageAreas: () => void; onSetArea: (id: string | null) => void;
  tags: TaskTag[]; onManageTags: () => void; tagShortcutsEnabled: boolean; tagging: boolean; onSetTag: (id: string, assigned: boolean) => void;
  task: Task; position: DetailPosition; onTogglePosition: () => void; title: string; busy: boolean; onClose: () => void; onSave: (changes: Changes) => Promise<boolean>; onDelete?: () => Promise<void>; undoMessage?: string; onUndo: UndoAction;
}) {
  const [name, setName] = useState(task.title);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [status, setStatus] = useState<Status>(task.status);
  const [completionPercent, setCompletionPercent] = useState(task.completionPercent ?? 0);
  const [notifyAt, setNotifyAt] = useState(localDateTime(task.notifyAt));
  const form = useRef<HTMLFormElement>(null);
  const [closing, setClosing] = useState(false);
  const [initialReminder, setInitialReminder] = useState(() => ({ local: localDateTime(task.notifyAt), raw: task.notifyAt }));
  const changes = { title: name.trim(), priority, status, completionPercent, notifyAt: notifyAt === initialReminder.local ? initialReminder.raw : notifyAt ? new Date(notifyAt).toISOString() : null };
  const initial = useRef(changes);
  const changeKey = JSON.stringify(changes);
  const autosave = useTaskAutosave(changeKey, true, () => changeKey === JSON.stringify(initial.current) ? null : changes, async (snapshot) => {
    const progress = snapshot.completionPercent === initial.current.completionPercent ? undefined : snapshot.completionPercent;
    if (!form.current?.checkValidity() || !snapshot.title || !await onSave({ ...snapshot, completionPercent: progress })) return false;
    initial.current = snapshot;
    return true;
  });
  async function undoWhileEditing() {
    if (!await autosave.flush()) return;
    const restored = (await onUndo())?.find((row) => row.id === task.id);
    if (!restored) return;
    const time = localDateTime(restored.notifyAt);
    initial.current = { ...changes, status: restored.status, notifyAt: restored.notifyAt };
    setStatus(restored.status); setNotifyAt(time); setInitialReminder({ local: time, raw: restored.notifyAt });
  }
  async function leave() { if (closing) return; setClosing(true); try { if (await autosave.flush()) onClose(); else form.current?.reportValidity(); } finally { setClosing(false); } }
  function submit(event: FormEvent) { event.preventDefault(); void leave(); }
  return <Modal position={position} onTogglePosition={onTogglePosition} title={title} onClose={() => void leave()} busy={closing || (busy && autosave.state !== "saving")}>
    {undoMessage ? <UndoNotice message={undoMessage} busy={busy || closing} onUndo={undoWhileEditing} /> : null}
    <form ref={form} id={`local-task-${task.id}`} onSubmit={submit}><fieldset disabled={busy && autosave.state !== "saving"}>
      <TaskProgressSlider value={completionPercent} onCommit={setCompletionPercent} disabled={closing || (busy && autosave.state !== "saving")} />
      <label>Title<input autoFocus required maxLength={300} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <WorkflowButtons options={[...COLUMNS.map((column) => ({ id: column.id, name: column.label })), { id: "done", name: "Done" }]} value={status} disabled={busy} onChange={(value) => { setStatus(value as Status); if (value === "done") setNotifyAt(""); }} />
      <ChoiceButtons label="Priority" order={uiSettings.priorityOrder} value={String(priority === 1 ? 2 : priority)} disabled={busy} onChange={(value) => setPriority(Number(value) as Priority)} options={PRIORITY_OPTIONS} />
      <ReminderField value={status === "done" ? "" : notifyAt} onChange={setNotifyAt} fired={Boolean(task.notifyFired && task.notifyAt && localDateTime(task.notifyAt) === notifyAt)} disabled={busy || status === "done"} />
    </fieldset><TaskArea areas={areas} value={task.areaId} disabled={busy} onChange={onSetArea} onManage={onManageAreas} /><TaskTags tags={tags} selected={(task.tags || []).map((tag) => tag.id)} onManage={onManageTags} shortcutsEnabled={tagShortcutsEnabled} disabled={tagging} onChange={onSetTag} /></form>
    <div className="form-actions"><span className={`save-status save-${autosave.state}`} role="status">{autosave.state === "saving" ? "Saving…" : autosave.state === "error" ? "Not saved · check required fields" : autosave.state === "unsaved" ? "Unsaved changes" : "Changes saved automatically"}</span><button className="primary" type="submit" form={`local-task-${task.id}`} disabled={closing}>{autosave.state === "error" ? "Retry save" : "Done"}</button></div>
    {onDelete ? <section className="delete-task-section"><button className="danger" type="button" disabled={busy} onClick={() => void onDelete()}>Delete task</button></section> : null}
  </Modal>;
}
