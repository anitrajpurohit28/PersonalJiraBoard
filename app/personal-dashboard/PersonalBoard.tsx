"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { settings, storageNamespace } from "../../config/settings.mjs";
import { orderNamedOptions, uiSettings } from "../../config/ui-settings.mjs";
import { COLUMNS, type Task, type JiraSession, type SyncQueue } from "../../lib/task-types";
import { JiraConnection, JiraTaskEditor } from "./JiraTaskEditor";
import { JiraWebAccess } from "./JiraTaskLink";
import { TaskModal as Modal } from "./TaskModal";
import { LocalTaskEditor } from "./LocalTaskEditor";
import { requestJson } from "./api";
import { SyncQueuePanel } from "./SyncQueuePanel";
import { TaskGroupCard } from "./TaskGroupCard";
import { TodaySections, type TodayPlacementForTask } from "./TodaySections";
import { TaskContextMenu, type TaskMenuTarget } from "./TaskContextMenu";
import { groupBoardTasks, filterTaskGroups, sortTaskGroups, orderSubtasks, selectableGroupTasks, isTaskOverdue, localDay, sortTodayGroups, type TaskGroup, type TodaySection } from "../../lib/board-tasks";
import { useDetailPosition } from "./useDetailPosition";
import { useBoardSort } from "./useBoardSort";
import { useCollapsedSubtasks } from "./useCollapsedSubtasks";
import { moveTaskBefore } from "../../lib/task-order";
import { hasTaskDragData } from "../../lib/task-drag";
import { ChoiceButtons } from "./ChoiceButtons";
import { TagManager } from "./TagManager";
import { TagFilters } from "./TagFilters";
import { TaskCompletionReports } from "./TaskCompletionReports";
import { useTaskSounds } from "./useTaskSounds";
import { AppUpdates } from "./AppUpdates";
import { ThemeToggle } from "./ThemeToggle";
import { AreaSwitcher } from "./AreaSwitcher";
import { AreaManager } from "./AreaManager";
import type { TaskArea as Area, AreaSyncInfo } from "../../lib/task-areas";
import type { TaskTag } from "../../lib/task-tags";
import { pendingAreaCounts, countTasksByLevel, taskCountLabel } from "../../lib/board-summary";
import { completedTaskMonths, completionDay } from "../../lib/completion-report";
import { reminderKey, remindersToFire } from "../../lib/task-reminders";
import { boardSyncStatus } from "../../lib/board-sync";
import { BOARD_UNDO_MS, type BoardUndo } from "../../lib/board-undo.mjs";
import { UndoNotice } from "./UndoNotice";
import { calendarDate } from "../../lib/task-calendar";
import { BoardCalendar } from "./BoardCalendar";
import { UpcomingTasks } from "./UpcomingTasks";
import { GoogleCalendarControl, useGoogleCalendar } from "./GoogleCalendarControl";
import { SavedFilters, TaskTable, type FilterSettings, type PlanningView } from "./PlanningViews";

const boardActivityKey = `${storageNamespace}-board-activity`;

function announceBoardActivity() {
  window.dispatchEvent(new Event(boardActivityKey));
  try { window.localStorage.setItem(boardActivityKey, crypto.randomUUID()); } catch { /* Windows can disable storage. */ }
}

type UndoFeedback = { message: string; previousSort?: string };
type BoardActionResult = { undo?: BoardUndo; warning?: string };
type RecurrenceDeleteScope = "occurrence" | "series";
type TaskSelection = { id: number; occurrenceDay?: string };
type RecurringDeletion = { task: Task; closeEditor: boolean; occurrenceDay: string | null } | { tasks: Task[] };
const occurrenceDateFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const newUndo = (): BoardUndo => ({ id: crypto.randomUUID(), expiresAt: Date.now() + BOARD_UNDO_MS });

function currentOccurrence(task: Task) {
  return task.scheduledFor || task.dueDate || task.recurrenceCurrent || task.recurrenceAnchor || null;
}

type BoardData = {
  tasks: Task[];
  areas?: Area[];
  areaSync?: AreaSyncInfo;
  tags?: TaskTag[];
};

function fetchBoardData(catalogs = false): Promise<BoardData> {
  return requestJson(`/api/tasks?view=all${catalogs ? "&catalogs=1" : ""}`);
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
  const [view, setView] = useState<PlanningView>("active");
  const [showCalendarPane, setShowCalendarPane] = useState(false);
  const [tableLayout, setTableLayout] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [calendarRange, setCalendarRange] = useState<{ from: string; to: string } | null>(null);
  const [initialSchedule, setInitialSchedule] = useState<{ day: string; time?: string }>();
  const [today, setToday] = useState(localDay);
  const [source, setSource] = useState<"all" | "jira" | "manual">("all");
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState("all");
  const [sort, setSort] = useBoardSort();
  const [collapsedSubtasks, setSubtasksCollapsed] = useCollapsedSubtasks();
  const [expandedCompletedSubtasks, setExpandedCompletedSubtasks] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [taskMenu, setTaskMenu] = useState<TaskMenuTarget | null>(null);
  const [taskSelection, setTaskSelection] = useState<TaskSelection | null>(null);
  const selectedId = taskSelection?.id ?? null;
  const [recurringDeletion, setRecurringDeletion] = useState<RecurringDeletion | null>(null);
  const [recurringDeleteError, setRecurringDeleteError] = useState("");
  const cancelRecurringDelete = useRef<HTMLButtonElement>(null);
  const [showNew, setShowNew] = useState(false);
  const [parentTaskId, setParentTaskId] = useState<number | null>(null);
  const [queueTarget, setQueueTarget] = useState<string | null>(null);
  const [modeDialog, setModeDialog] = useState<"warning" | "sync" | "resume" | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeError, setModeError] = useState("");
  const modeRevision = useRef(0);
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

  const applyBoard = useCallback((next: BoardData, orderWrite: number) => {
    setTasks(next.tasks);
    const { areas, tags } = next;
    if (areas && orderWrite === areaOrderWrite.current && !areaOrderBusy.current) {
      setAreas(areas);
      setAreaId((current) => areas.some((area) => area.id === current) ? current : "");
    }
    if (next.areaSync) setAreaSync(next.areaSync);
    if (tags) {
      setTags(tags);
      setTagIds((current) => current.filter((id) => tags.some((tag) => tag.id === id)));
    }
  }, []);

  const refresh = useCallback(async (onTasks?: (next: Task[]) => void, announce = true, catalogs = false) => {
    const orderWrite = areaOrderWrite.current;
    const next = await fetchBoardData(catalogs);
    applyBoard(next, orderWrite);
    onTasks?.(next.tasks);
    if (announce) announceBoardActivity();
  }, [applyBoard]);

  const refreshCatalogs = () => refresh(undefined, true, true);

  useEffect(() => {
    if (!undoAction) return;
    const timer = window.setTimeout(() => setUndoAction((current) => current?.id === undoAction.id ? null : current), undoAction.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [undoAction]);

  useEffect(() => {
    let cancelled = false;
    const orderWrite = areaOrderWrite.current;
    void fetchBoardData(true).then((next) => {
      if (cancelled) return;
      let savedArea = "";
      try { savedArea = localStorage.getItem(`${storageNamespace}-area`) || ""; } catch { /* Private browsing can disable saved preferences. */ }
      applyBoard(next, orderWrite);
      setAreaId(next.areas?.some((area) => area.id === savedArea) ? savedArea : "");
    })
      .catch((error) => { if (!cancelled) setError(error.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [applyBoard]);

  const sync = useCallback(async (force = false, retryPending = false) => {
    const inFlight = syncInFlight.current;
    if (inFlight) {
      if (!force && !retryPending) return;
      await inFlight;
      if (syncInFlight.current) return;
    }
    if (force) setSyncing(true);
    const revision = modeRevision.current;
    syncInFlight.current = (async () => {
      try {
        const orderWrite = areaOrderWrite.current;
        const result = await requestJson("/api/jira/sync", { method: "POST", body: JSON.stringify({ refresh: force, retryPending, includeBoard: true }) });
        if (revision !== modeRevision.current) return;
        applyBoard(result.board, orderWrite);
        seenRevision.current = result.queue?.revision ?? seenRevision.current;
        setSession((current) => {
          const { queue, connected, phase, paused, hasCredential, credentialSource, connectionError, message } = result;
          if (!current || !queue || queue.revision < (current.queue?.revision ?? -1)) return current;
          return force && current.syncMode === "normal"
            ? { ...current, queue, connected, phase, paused, hasCredential, credentialSource, connectionError, message }
            : { ...current, queue };
        });
        setSyncError(force && !result.connected ? result.connectionError || result.message || "Unable to reach Jira." : "");
        if (force && result.connected) {
          setMessage(result.queue?.attention ? "Some Jira changes need attention."
            : result.queue?.pending ? "Jira is connected. Some changes are still queued."
            : "Jira sync complete.");
        }
      } catch (error) {
        if (revision === modeRevision.current) setSyncError(error instanceof Error ? error.message : "Unable to sync tasks. Your changes remain saved on this device.");
      }
    })().finally(() => {
      syncInFlight.current = null;
      if (force) setSyncing(false);
      if (force || retryPending) announceBoardActivity();
    });
    await syncInFlight.current;
  }, [applyBoard]);

  useEffect(() => {
    type Reason = "open" | "focus" | "saved" | "other-window" | "online" | "working";
    let cancelled = false;
    let timer: number | undefined;
    let checking = false;
    let followUp: Reason | null = null;
    const schedule = (reason: Reason, delay = 100) => {
      if (cancelled) return;
      if (checking) {
        if (reason === "online" || followUp !== "online") followUp = reason;
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void check(reason), delay);
    };
    async function check(reason: Reason) {
      checking = true;
      const revision = modeRevision.current;
      let working = false;
      try {
        const next: JiraSession = await requestJson("/api/jira/session");
        if (cancelled || revision !== modeRevision.current) return;
        // WebView2/Windows connectivity hints can disagree with working Jira requests.
        setSession(next);
        const privateBoard = next.syncMode === "local" || next.syncMode === "held";
        if (privateBoard) {
          if (reason === "saved" || reason === "other-window") {
            // The write routes already put the local snapshot in the board database.
            seenRevision.current = next.queue?.revision ?? seenRevision.current;
            if (reason === "other-window") await refresh(undefined, false, true);
          } else if (next.availableOffline && next.queue && next.queue.revision !== seenRevision.current) {
            // Recover a local change saved by the helper before the last board process exited.
            const queue: SyncQueue = await requestJson("/api/jira/queue");
            if (cancelled || revision !== modeRevision.current) return;
            seenRevision.current = queue.revision;
            await refresh(undefined, false);
            setSession((current) => current ? { ...current, queue } : current);
          }
        } else {
          if (reason === "online" && next.queue?.pending && !next.paused) await sync(false, true);
          else if (next.availableOffline && next.queue?.revision !== seenRevision.current) await sync();
          else if (reason === "other-window") await refresh(undefined, false, true);
          const starting = next.phase === "connecting" ||
            (next.phase === "disconnected" && next.hasCredential === true && !next.availableOffline);
          working = !next.paused && (starting || Boolean(next.syncing) ||
            (next.hasCredential === true && (next.phase === "cached" || next.connected) &&
              Boolean(next.queue?.entries.some((entry) => entry.status === "pending" || entry.status === "sending"))));
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unable to check the Jira service.";
        if (!cancelled && revision === modeRevision.current) setSession((current) => ({ ...current, connected: false, phase: "unavailable", connectionError: detail, message: detail }));
      } finally {
        checking = false;
        if (followUp) { const reason = followUp; followUp = null; schedule(reason); }
        else if (working && revision === modeRevision.current) schedule("working", 2500);
      }
    }
    void check("open");
    const onFocus = () => { if (!document.hidden) schedule("focus"); };
    const onSaved = () => schedule("saved");
    const onOnline = () => schedule("online");
    const onStorage = (event: StorageEvent) => { if (event.key === boardActivityKey) schedule("other-window"); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onFocus);
    window.addEventListener(boardActivityKey, onSaved);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true; window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onFocus);
      window.removeEventListener(boardActivityKey, onSaved);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh, sync]);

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
          await refresh(undefined, false);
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
    : sortTaskGroups(view === "active" ? activeGroups : view === "done" ? doneGroups : (view === "calendar" || view === "upcoming") ? [] : filterTaskGroups(allGroups, { ...filters, view }, today), sort, today);
  const splitCalendar = view !== "calendar" && showCalendarPane;
  const calendarOpen = view === "calendar" || splitCalendar;
  const calendarTasks = calendarOpen || view === "upcoming"
    ? (["active", "done"] as const).flatMap((calendarView) => filterTaskGroups(allGroups, { ...filters, areaId: undefined, view: calendarView }, today).flatMap((group) => group.matches))
    : [];
  const updateCalendarRange = useCallback((range: { from: string; to: string }) => {
    setCalendarRange((current) => current?.from === range.from && current.to === range.to ? current : range);
  }, []);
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
  const selectedOccurrenceLabel = taskSelection?.occurrenceDay && occurrenceDateFormat.format(calendarDate(taskSelection.occurrenceDay));
  const currentAreaName = areas.find((area) => area.id === areaId)?.name || "Unassigned";
  const reminderCount = tasks.filter((task) => !task.archived && task.notifyAt).length;
  const overdueCount = tasks.filter((task) => isTaskOverdue(task, today)).length;
  function resetFilters() { setQuery(""); setPriority("all"); setSource("all"); setTagIds([]); setSort("priority"); }
  const connecting = session?.phase === "connecting";
  const localMode = session?.syncMode === "local";
  const syncOnHold = localMode || session?.syncMode === "held";
  const calendar = useGoogleCalendar(calendarOpen, calendarRange, loading ? null : tasks);
  const areaNames = new Map(areas.map((area) => [area.id, area.name]));
  function openTask(id: number, occurrenceDay?: string) { setError(""); setTaskSelection({ id, occurrenceDay }); }
  function newTask(schedule?: { day: string; time?: string }) {
    setError(""); setParentTaskId(null); setInitialSchedule(schedule); setShowNew(true);
  }
  function applyFilter(value: FilterSettings) {
    chooseArea(areas.some(({ id }) => id === value.areaId) ? value.areaId : "");
    setView(value.view); setTableLayout(Boolean(value.table)); setQuery(value.query);
    setSource(value.source); setPriority(value.priority); setSort(value.sort);
    setTagIds(value.tagIds.filter((id) => tags.some((tag) => tag.id === id)));
  }
  const available = Boolean(session?.connected || session?.availableOffline);
  const nextRepeatAt = tasks.reduce((earliest, task) =>
    task.archived && task.recurrence && task.recurrenceReadyAt != null ? Math.min(earliest, task.recurrenceReadyAt) : earliest, Infinity);
  useEffect(() => {
    if (!available || !Number.isFinite(nextRepeatAt)) return;
    let cancelled = false;
    let timer: number | undefined;
    function schedule(at: number) {
      if (!cancelled) timer = window.setTimeout(() => void repeatCompletedTasks(), Math.max(0, at - Date.now()));
    }
    async function repeatCompletedTasks() {
      try {
        const result = await requestJson("/api/tasks/repeat", { method: "POST" });
        if (cancelled) return;
        if (result.created || result.nextReadyAt !== nextRepeatAt) await refresh(undefined, Boolean(result.created));
        if (result.warning) setMessage((current) => current || result.warning);
        if (typeof result.nextReadyAt === "number") schedule(Math.max(result.nextReadyAt, Date.now() + 1000));
      } catch {
        // A restart or disconnected helper can interrupt a saved job. Retry after a pause.
        schedule(Date.now() + 60000);
      }
    }
    schedule(nextRepeatAt);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [available, nextRepeatAt, refresh]);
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
    if (areaView || view === "calendar") { setQuery(""); setTagIds([]); setPriority("all"); setSource("all"); setChecked(new Set()); }
    try { localStorage.setItem(`${storageNamespace}-area`, id); } catch { /* Preferences are optional. */ }
  }
  function openArea(id: string) {
    chooseArea(id);
    if (view === "calendar") {
      setView("active");
      setShowCalendarPane(false);
    }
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
        announceBoardActivity();
        setError("");
      } catch (error) { setError(error instanceof Error ? error.message : "Unable to save tag."); }
      finally { setTaggingId(null); }
    });
    await tagWrites.current;
  }

  async function connect(token = "", remember = false) {
    setConnectingBusy(true);
    let askForToken = showConnection || Boolean(token);
    try {
      setError(""); setSyncError("");
      const next: JiraSession = await requestJson("/api/jira/session", { method: "POST", body: JSON.stringify({ action: "connect", apiToken: token || undefined, remember }) });
      setSession(next);
      if (!next.connected) {
        askForToken ||= !next.hasCredential || (next.phase === "error" && next.paused === true);
        throw new Error(next.connectionError || next.message || "Unable to connect to Jira.");
      }
      setShowConnection(false);
      seenRevision.current = -1;
      void sync(true);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unable to connect to Jira.";
      if (askForToken || (error as { status?: number }).status === 401) {
        setQueueTarget(null); setShowConnection(true); setError(detail);
      } else setSyncError(detail);
    } finally { setConnectingBusy(false); }
  }

  function reconnect() {
    if (localMode || modeBusy || connecting || connectingBusy || syncing || syncInFlight.current) return;
    if (session?.syncMode === "held") {
      setQueueTarget(null); setModeError(""); setModeDialog("resume"); return;
    }
    if (session?.hasCredential && session.phase !== "error") void connect();
    else { setQueueTarget(null); setError(""); setShowConnection(true); }
  }

  async function pauseSync() {
    setConnectingBusy(true);
    try {
      const next = await requestJson("/api/jira/session", { method: "POST", body: JSON.stringify({ action: "pause" }) });
      setSession(next); setSyncError(""); announceBoardActivity();
    } catch (error) { setSyncError(error instanceof Error ? error.message : "Unable to pause Jira sync."); }
    finally { setConnectingBusy(false); }
  }

  async function changeMode(action: "enable" | "leave" | "resume", upload?: boolean) {
    setModeBusy(true); setModeError("");
    modeRevision.current++;
    try {
      const next = await requestJson("/api/jira/local-mode", { method: "POST", body: JSON.stringify({ action, sync: upload }) });
      modeRevision.current++;
      setSession(next);
      seenRevision.current = next.queue?.revision ?? -1;
      setModeDialog(null); setQueueTarget(null); setShowConnection(false); setSyncError("");
      setMessage(action === "enable" ? "Local Mode is on. Jira sync is blocked."
        : upload ? "Jira sync approved." : "Local Mode is off. Your saved changes remain on this device until you approve syncing.");
      if (upload) void sync(true);
      else await refresh().catch((error) => {
        announceBoardActivity();
        setError(error instanceof Error ? error.message : "Unable to refresh the local board.");
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unable to change Local Mode.";
      if (modeDialog) setModeError(detail);
      else setError(detail);
    } finally { setModeBusy(false); }
  }

  function toggleCompletedSubtasks(key: string) {
    setExpandedCompletedSubtasks((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }
  function toggle(id: number) {
    setChecked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function openRecurringDeletion(target: RecurringDeletion) {
    setRecurringDeleteError("");
    setRecurringDeletion(target);
  }

  async function deleteTask(task: Task, closeEditor: boolean, recurrenceScope?: RecurrenceDeleteScope, occurrenceDay = currentOccurrence(task)) {
    if (mutationInFlight.current) return;
    if (task.recurrence && !recurrenceScope) {
      openRecurringDeletion({ task, closeEditor, occurrenceDay });
      return;
    }
    if (!recurrenceScope) {
      const confirmation = closeEditor
        ? task.source === "jira"
          ? `Delete “${task.title}” from Jira and remove its private notes when sync completes? This cannot be undone after Jira confirms deletion. Unselected subtasks will be kept.`
          : `Delete “${task.title}” and its notes? This cannot be undone.`
        : `Delete “${task.title}”${task.source === "jira" ? " from Jira" : ""}? This cannot be undone after deletion syncs. Unselected subtasks will be kept.`;
      if (!window.confirm(confirmation)) return;
    }
    let applied = false;
    await mutate(async () => {
      try {
        const result = await requestJson(`/api/tasks/${task.id}`, {
          method: "DELETE",
          body: JSON.stringify({
            confirmDelete: true, recurrenceScope,
            ...(recurrenceScope ? { selectedOccurrence: occurrenceDay, expectedOccurrence: currentOccurrence(task) } : {}),
          }),
        });
        applied = true;
        return result;
      } catch (error) {
        if (recurrenceScope) setRecurringDeleteError(error instanceof Error ? error.message : "Unable to delete the recurring task.");
        throw error;
      }
    });
    if (applied) {
      setRecurringDeletion(null);
      if (closeEditor) setTaskSelection((current) => current?.id === task.id ? null : current);
    }
  }

  async function bulk(action: "done" | "delete", selection = checkedVisible, recurrenceScope?: RecurrenceDeleteScope) {
    const ids = selection.map((task) => task.id);
    if (!ids.length || mutationInFlight.current) return;
    const jiraCount = selection.filter((task) => task.source === "jira").length;
    if (action === "delete" && !recurrenceScope && selection.some((task) => task.recurrence)) {
      openRecurringDeletion({ tasks: selection });
      return;
    }
    if (action === "delete" && !recurrenceScope && !window.confirm(`Permanently delete ${ids.length} selected ${ids.length === 1 ? "task" : "tasks"}${jiraCount ? `, including ${jiraCount} Jira ${jiraCount === 1 ? "issue" : "issues"} from Jira` : ""}, and their private notes? This cannot be undone. Unselected subtasks will not be deleted.`)) return;
    mutationInFlight.current = true; setBusy(true);
    try {
      const expectedOccurrences = recurrenceScope ? Object.fromEntries(selection.filter((task) => task.recurrence)
        .map((task) => [task.id, currentOccurrence(task)])) : undefined;
      const result = await requestJson("/api/tasks/bulk", { method: "POST", body: JSON.stringify({
        action, ids, confirmDelete: action === "delete", undo: action === "done" ? newUndo() : undefined, recurrenceScope, expectedOccurrences,
      }) });
      if (recurrenceScope) setRecurringDeletion(null);
      const succeeded = new Set<number>(result.succeededIds);
      showUndo(result, { message: `${succeeded.size} ${succeeded.size === 1 ? "task" : "tasks"} marked Done.` });
      setChecked(new Set(ids.filter((id) => !succeeded.has(id))));
      if (selectedId !== null && succeeded.has(selectedId)) setTaskSelection(null);
      await refresh();
      const outcome = action === "done" ? "marked done" : recurrenceScope === "occurrence" ? "updated" : "removed";
      if (!result.undo) setMessage(`${succeeded.size} ${succeeded.size === 1 ? "task" : "tasks"} ${outcome}${result.pending ? syncOnHold ? " · Saved on this device" : " · Saved for sync" : ""}.`);
      setError(result.failed.length ? result.failed.map((item: { key: string; error: string }) => `${item.key}: ${item.error}`).join(" ") : "");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unable to update the selected tasks.";
      setError(detail);
      if (recurrenceScope) setRecurringDeleteError(detail);
    }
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
  function scheduleOnCalendar(task: Task, day: string, time?: string) {
    if (task.archived || (task.scheduledFor === day && (time === undefined || task.scheduledTime === time))) return;
    return mutate(() => requestJson(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({
      scheduledFor: day, ...(time ? { scheduledTime: time } : {}), undo: newUndo(),
    }) }), { message: "Task rescheduled." });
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
  const renderListGroup = (group: TaskGroup, placement?: TodayPlacementForTask) => <TaskGroupCard key={group.key} group={group} onContextMenu={openTaskMenu} onSyncAttention={(task) => setQueueTarget(task.jiraKey)} filterSubtasks={filterSubtasks} today={view === "today" ? today : undefined} todayAreaNames={todayAreaNames} todayPlacement={placement} onTagFilter={toggleTagFilter} completedSubtasksExpanded={expandedCompletedSubtasks.has(collapseKey(group))} onToggleCompletedSubtasks={() => toggleCompletedSubtasks(collapseKey(group))} subtasksCollapsed={collapsedSubtasks.has(collapseKey(group))} onToggleSubtasks={() => setSubtasksCollapsed([collapseKey(group)], !collapsedSubtasks.has(collapseKey(group)))} checked={checked} selectedId={selectedId} disabled={busy} onToggle={toggle} onOpen={openTask} onMove={(task) => void move(task, task.archived ? "restore" : "done")} />;
  return (
    <JiraWebAccess.Provider value={session?.syncMode === "normal" && !modeBusy}>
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
          <AreaSwitcher selectionDisabled={view === "overdue"} onReorder={reorderAreas} saving={areaOrderSaving} areas={areas} counts={areaCounts} managed={areaSync?.managed} value={areaView ? areaId : null} onChange={openArea} onManage={() => setShowAreas(true)} />
        </div>
      </header>

      <div className="board-layout">
        <aside className="board-sidebar" aria-label="Board sidebar">
          <nav ref={boardTools} className="board-tools" aria-label="Board tools">
            <button type="button" className="primary sidebar-create" aria-keyshortcuts="Control+N" disabled={!available || busy || modeBusy} title={!available ? "Enable Local Mode or connect Jira to create tasks" : "New task (Ctrl+N)"} onClick={() => newTask()}>
              <span className="sidebar-plus" aria-hidden="true">+</span> <span>New task <span aria-hidden="true">(n)</span></span>
            </button>
            <button type="button" className="view-filter" aria-keyshortcuts="Control+T" aria-pressed={view === "today"} onClick={() => setView("today")} title="Today (Ctrl+T) · Fired reminders, overdue tasks, and tasks due or planned for today across all areas."><span>Today <span aria-hidden="true">(t)</span></span> <span className="sidebar-count">{taskCountLabel(todayCount)}</span></button>
            <div className="sidebar-views" role="group" aria-label="Task views for the selected area">
              <button type="button" aria-keyshortcuts="Control+A" aria-pressed={view === "active"} onClick={() => setView("active")} title="Active (Ctrl+A) · Main tasks – subtasks"><span>Active <span aria-hidden="true">(a)</span></span> <span className="sidebar-count">{taskCountLabel(activeCount)}</span></button>
              <button type="button" aria-keyshortcuts="Control+D" aria-pressed={view === "done"} onClick={() => setView("done")} title="Done (Ctrl+D) · Completed this month in the selected area. Main tasks – subtasks."><span>Done <span aria-hidden="true">(d)</span></span> <span className="sidebar-count">{taskCountLabel(doneCount)}</span></button>
            </div>
            <button type="button" className="view-filter" aria-pressed={view === "calendar"} onClick={() => setView("calendar")}
              onDragEnter={(event) => {
                if (view !== "calendar" && !showCalendarPane && hasTaskDragData(event.dataTransfer)) setShowCalendarPane(true);
              }}>Calendar</button>
            <button type="button" className="view-filter" aria-pressed={view === "upcoming"} onClick={() => setView("upcoming")}>Upcoming</button>
            <button type="button" className="sidebar-reports" aria-keyshortcuts="Control+R" aria-haspopup="dialog" title="Reports (Ctrl+R)" disabled={loading} onClick={() => setShowReports(true)}><span>Reports <span aria-hidden="true">(r)</span></span></button>
            <button type="button" className="view-filter" aria-pressed={view === "reminders"} onClick={() => { resetFilters(); setView(view === "reminders" ? "active" : "reminders"); }} title="Show tasks with reminders across all areas">Reminders <span className="sidebar-count">({reminderCount})</span></button>
            <button type="button" className="view-filter" aria-pressed={view === "overdue"} onClick={() => { resetFilters(); setView(view === "overdue" ? "active" : "overdue"); }} title="Show overdue tasks across all areas">Overdue <span className="sidebar-count">({overdueCount})</span></button>
            <button type="button" onClick={toggleDetailPosition} aria-label={`Open task details in ${detailPosition === "right" ? "the center" : "the right side"}`} title="Remembered on this device">Details: {detailPosition === "right" ? "Right" : "Center"}</button>
            <ThemeToggle />
            <button type="button" onClick={() => setShowTags(true)}>Tags</button>
            <button type="button" className="view-filter" aria-pressed={localMode} disabled={!session || busy || modeBusy || connectingBusy}
              onClick={() => { setModeError(""); if (localMode) setModeDialog("warning"); else void changeMode("enable"); }}>
              Local Mode <span className="sidebar-count">{localMode ? "On" : "Off"}</span>
            </button>
            <button type="button" className={`connection ${syncStatus.tone}`} aria-haspopup="dialog" aria-label={`Jira sync · ${syncStatus.label}`} aria-busy={syncing || connecting || connectingBusy} title="Open Jira sync details" disabled={session === null || modeBusy} onClick={() => { if (!available && session?.phase === "disconnected") reconnect(); else setQueueTarget(""); }}>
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

          <div className="planning-layout-tools">
            {view !== "calendar" && view !== "upcoming" ? <div className="segmented" role="group" aria-label="Task layout">
              <button type="button" aria-pressed={!tableLayout} onClick={() => setTableLayout(false)}>Default</button>
              <button type="button" aria-pressed={tableLayout} onClick={() => setTableLayout(true)}>Table</button>
            </div> : null}
            <button type="button" aria-haspopup="dialog" onClick={() => setShowFilters(true)}>Saved filters</button>
            {view !== "calendar" ? <button type="button" aria-expanded={splitCalendar} aria-controls={splitCalendar ? "board-calendar-pane" : undefined}
              onClick={() => setShowCalendarPane((open) => !open)}>{splitCalendar ? "Hide calendar" : "Show calendar"}</button> : null}
          </div>
          <div className="board-planning-layout" data-split={splitCalendar || undefined}>
          {view === "upcoming" ? <UpcomingTasks tasks={calendarTasks} dropTasks={tasks} today={today} areaNames={areaNames}
            disabled={busy} onOpen={openTask} onCreate={available ? (day) => newTask({ day }) : undefined}
            onSchedule={(task, day) => void scheduleOnCalendar(task, day)} /> : view !== "calendar" ? <div className="board-planning-tasks">
          <section className="bulk-bar" aria-label="Bulk task actions" aria-busy={busy}>
            <label><input ref={selectAll} type="checkbox" checked={allChecked} disabled={busy || loading || !visible.length} title="Select matching tasks; hidden completed subtasks are excluded" onChange={() => setChecked(allChecked ? new Set() : new Set(visible.map((task) => task.id)))} /> Select all ({visible.length})</label>
            <span className="task-count" role="status">{loading ? "Loading…" : `${groups.length} task ${groups.length === 1 ? "group" : "groups"}`}{query ? ` · ${visible.length} matches` : ""}</span>
            {collapsibleGroups.length ? <button className="subtasks-toggle-all" type="button" onClick={() => setSubtasksCollapsed(collapsibleGroups.map(collapseKey), !allSubtasksCollapsed)}>{allSubtasksCollapsed ? "Expand all subtasks" : "Collapse all subtasks"}</button> : null}
            {checked.size ? <div className="bulk-actions"><span className="selection-count" role="status">{checkedVisible.length} selected</span><button disabled={busy} onClick={() => setChecked(new Set())}>Clear</button><label className="bulk-area-move"><span className="sr-only">Move selected tasks to area</span><select aria-label="Move selected tasks to area" value="" disabled={busy} title="Moves selected tasks, their parent tasks and all subtasks" onChange={(event) => { if (event.target.value) void moveTasksToArea(checkedVisible.map((task) => task.id), event.target.value === "unassigned" ? null : event.target.value); }}><option value="" disabled>Move to area…</option><option value="unassigned">Unassigned</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>{view === "active" || view === "today" ? <button disabled={busy} onClick={() => void bulk("done")}>Mark selected done</button> : null}<button className="danger" disabled={busy} onClick={() => void bulk("delete")}>Delete selected</button></div> : null}
            <details className="search-help"><summary>Search help</summary><p id="search-help">Search by title, key, description, labels, notes, cached comments, or subtasks. Combine words, use &quot;exact phrases&quot; or -exclude. Filters: key:KAN2, tag:work, priority:high, status:&quot;In Progress&quot;, label:home, comment:&quot;follow up&quot;, due:overdue, has:comments, is:subtask. Cmd/Ctrl+F or / focuses search; Esc clears it.</p></details>
          </section>

          {!loading && !groups.length ? <p className="empty-state" role="status">{query || priority !== "all" || tagIds.length ? "No tasks match your search or filters. Try clearing them or switching Active / Done." : view === "overdue" ? "No overdue tasks." : view === "reminders" ? "No tasks have reminders set. Add a reminder in task details." : view === "done" ? "No completed tasks." : view === "today" ? "Nothing planned, due, or waiting for attention today across all areas." : `No active tasks in ${currentAreaName}.`}</p> : null}
          {loading ? <p className="empty-state" role="status">Loading tasks…</p> : tableLayout ? <TaskTable tasks={visible} areaNames={areaNames} disabled={busy} checked={checked} onToggle={toggle} onOpen={openTask} onComplete={(task) => void move(task, task.archived ? "restore" : "done")} /> : view === "active" ? <section className="task-board" aria-label="Active tasks">{displayColumns.map((column) => {
            const rows = groups.filter((group) => inColumn(group, column));
            return <section className="task-column" key={column.id} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { event.preventDefault(); void drop(column); }}>
              <h2>{column.label}<span>{rows.length}</span></h2>
              {rows.map((group) => <TaskGroupCard key={group.key} group={group} onContextMenu={openTaskMenu} onSyncAttention={(task) => setQueueTarget(task.jiraKey)} filterSubtasks={tagIds.length > 0} onTagFilter={toggleTagFilter} completedSubtasksExpanded={expandedCompletedSubtasks.has(collapseKey(group))} onToggleCompletedSubtasks={() => toggleCompletedSubtasks(collapseKey(group))} subtasksCollapsed={collapsedSubtasks.has(collapseKey(group))} onToggleSubtasks={() => setSubtasksCollapsed([collapseKey(group)], !collapsedSubtasks.has(collapseKey(group)))} checked={checked} selectedId={selectedId} disabled={busy} onToggle={toggle} onOpen={openTask} onMove={(task) => void move(task, task.archived ? "restore" : "done")} onDragStart={setDraggingId} onDragEnd={() => setDraggingId(null)} onSubtaskDrop={(before) => { if (!group.parent || tasks.find((task) => task.id === draggingId)?.parentKey !== group.parent.jiraKey) return false; void dropSubtask(group.parent.jiraKey, before); return true; }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void drop(column, group.parent?.id); }} />)}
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
          </div> : null}
          {calendarOpen ? <div id="board-calendar-pane" className="board-planning-calendar">
            {splitCalendar ? <p className="muted calendar-drop-help">Drag a task onto a date or time slot to schedule it.</p> : null}
            <BoardCalendar key={splitCalendar ? "pane" : "main"} tasks={calendarTasks} dropTasks={splitCalendar ? tasks : undefined}
              today={today} disabled={busy} events={calendar.events}
              onRangeChange={updateCalendarRange} onOpenTask={openTask}
              onCreateTask={available ? (day, time) => newTask({ day, time }) : undefined}
              onScheduleTask={(task, day, time) => void scheduleOnCalendar(task, day, time)}
              onCompleteTask={(task) => void move(task, task.archived ? "restore" : "done")}
              calendarConnection={<GoogleCalendarControl calendar={calendar} />} />
          </div> : null}
          </div>
        </div>
      </div>

      {showFilters ? <SavedFilters current={{ view, query, areaId, source, priority, tagIds, sort, table: tableLayout }} onApply={applyFilter} onClose={() => setShowFilters(false)} /> : null}
      {showAreas ? <AreaManager areas={areas} sync={areaSync} onChanged={refreshCatalogs} onClose={() => setShowAreas(false)} /> : null}
      {showTags ? <TagManager tags={tags} syncOnHold={syncOnHold} onChanged={refreshCatalogs} onClose={() => setShowTags(false)} /> : null}
      {showReports ? <TaskCompletionReports tasks={tasks} areas={areas} initialAreaId={areaId} today={today} onClose={() => setShowReports(false)} onOpenTask={(id) => { setShowReports(false); openTask(id); }} /> : null}
      {showConnection && !syncOnHold && !modeBusy ? <JiraConnection session={session} busy={connectingBusy} error={error} onClose={() => setShowConnection(false)} onConnect={connect} /> : null}
      {modeDialog ? <Modal key={modeDialog} title={modeDialog === "warning" ? "Turn off Local Mode?" : "Sync all tasks to Jira?"} busy={modeBusy} compact
        onClose={() => setModeDialog(null)}>
        {modeDialog === "warning" ? <p role="alert">Your saved tasks and changes can be uploaded to your configured Jira board when you turn off Local Mode. You’ll choose whether to sync on the next screen.</p>
          : <p>Yes sends new tasks, schedules, and pending edits or deletions to Jira. No keeps your work on this device and holds Jira sync until you approve it.</p>}
        {modeError ? <p role="alert" className="notice error">{modeError}</p> : null}
        <div className="form-actions">
          {modeDialog === "warning" ? <>
            <button type="button" disabled={modeBusy} onClick={() => setModeDialog(null)}>Cancel</button>
            <button type="button" className="primary" onClick={() => setModeDialog("sync")}>Continue</button>
          </> : <>
            <button type="button" disabled={modeBusy} onClick={() => { if (modeDialog === "resume") setModeDialog(null); else void changeMode("leave", false); }}>No</button>
            <button type="button" className="primary" disabled={modeBusy} onClick={() => void changeMode(modeDialog === "resume" ? "resume" : "leave", true)}>Yes</button>
          </>}
        </div>
      </Modal> : null}
      {queueTarget !== null ? <SyncQueuePanel session={session} status={syncStatus.label} syncError={syncError} targetKey={queueTarget} syncing={syncing || Boolean(session?.syncing)} busy={connecting || connectingBusy} onClose={() => setQueueTarget(null)} onChanged={refreshCatalogs} onConnect={reconnect} onPause={() => void pauseSync()} onSync={() => void sync(true)} /> : null}
      {taskMenu && menuTask ? <TaskContextMenu key={menuTask.id} target={taskMenu} task={menuTask} session={session} areas={areas} onClose={() => setTaskMenu(null)} onOpen={() => openTask(menuTask.id)} onAddSubtask={() => { setParentTaskId(menuTask.id); setShowNew(true); }} onMove={(status) => void move(menuTask, status)} today={today} onPlanToday={(day) => void planToday(menuTask, day)} onSetArea={(id) => void moveTasksToArea([menuTask.id], id)} onUpdate={(payload) => void updateTask(menuTask, payload)} onDelete={() => void deleteTask(menuTask, false)} /> : null}
      {showNew ? <JiraTaskEditor areas={areas} defaultAreaId={areaId || null} onSetArea={(task, id) => void moveTasksToArea([task.id], id)} tags={tags} tagShortcutsEnabled={!showTags && !showAreas} taggingId={taggingId} onSetTaskTag={(task, id, assigned) => void setTaskTag(task, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={parentTaskId ? `create-subtask:${parentTaskId}` : "create-task"} initialSchedule={parentTask ? undefined : initialSchedule} parentTask={parentTask} tasks={tasks} session={session} busy={busy} available={available} connected={Boolean(session?.connected)} serverError={error} onClose={() => { setShowNew(false); if (parentTaskId) openTask(parentTaskId); setParentTaskId(null); setInitialSchedule(undefined); }} onChanged={refresh} onSave={(payload) => mutate(async () => { const result = await requestJson("/api/tasks", { method: "POST", body: JSON.stringify(payload) }); setMessage(result.warning || (result.pending ? (syncOnHold ? "Task saved on this device." : "Task saved on this device and queued for Jira sync.") : `Created ${result.jiraKey} in Jira.`)); return result; })} /> : null}
      {selected?.source === "jira" ? <JiraTaskEditor areas={areas} defaultAreaId={areaId || null} onSetArea={(task, id) => void moveTasksToArea([task.id], id)} tags={tags} tagShortcutsEnabled={!showTags && !showAreas} taggingId={taggingId} onSetTaskTag={(task, id, assigned) => void setTaskTag(task, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={`edit:${selected.id}`} task={selected} occurrenceLabel={selectedOccurrenceLabel} tasks={tasks} session={session} busy={busy} available={available} connected={Boolean(session?.connected)} serverError={error} onClose={() => setTaskSelection(null)} onChanged={refresh} onAddSubtask={(parent) => { setTaskSelection(null); setParentTaskId(parent.id); setShowNew(true); }} onOpenTask={openTask} onRenameSubtask={(child, title, baseSummary) => mutate(() => requestJson(`/api/tasks/${child.id}`, { method: "PATCH", body: JSON.stringify({ fields: { summary: title }, baseFields: { summary: baseSummary }, expectedUpdatedAt: child.jiraUpdatedAt }) }))} undoMessage={undoAction?.message} onUndo={runUndo} onSave={(payload) => updateTask(selected, payload)} onDelete={() => deleteTask(selected, true, undefined, taskSelection?.occurrenceDay)} /> : selected ? <LocalTaskEditor areas={areas} onSetArea={(id) => void moveTasksToArea([selected.id], id)} tags={tags} tagShortcutsEnabled={!showTags && !showAreas} tagging={taggingId === selected.id} onSetTag={(id, assigned) => void setTaskTag(selected, id, assigned)} position={detailPosition} onTogglePosition={toggleDetailPosition} key={`edit:${selected.id}`} task={selected} occurrenceLabel={selectedOccurrenceLabel} busy={busy} onClose={() => setTaskSelection(null)} undoMessage={undoAction?.message} onUndo={runUndo} onSave={(changes) => updateTask(selected, changes)} onDelete={() => deleteTask(selected, true, undefined, taskSelection?.occurrenceDay)} /> : null}
      {recurringDeletion ? <Modal title={"task" in recurringDeletion ? "Delete recurring task" : "Delete selected tasks"} busy={busy} compact
        initialFocus={cancelRecurringDelete} onClose={() => setRecurringDeletion(null)}>
        <p>{"task" in recurringDeletion ? `“${recurringDeletion.task.title}” repeats.` : "Choose what to delete for the recurring tasks in your selection."}</p>
        {"task" in recurringDeletion && recurringDeletion.occurrenceDay ? <p>Selected occurrence <strong><time dateTime={recurringDeletion.occurrenceDay}>{occurrenceDateFormat.format(calendarDate(recurringDeletion.occurrenceDay))}</time></strong></p> : null}
        <p className="muted">Delete this occurrence removes just the selected date. Delete entire series removes that date and later occurrences, starting no earlier than today.</p>
        {"tasks" in recurringDeletion && recurringDeletion.tasks.some((task) => !task.recurrence) ? <p className="muted">Both options permanently delete the selected one-time tasks.</p> : null}
        {recurringDeleteError ? <p className="notice error" role="alert">{recurringDeleteError}</p> : null}
        <div className="form-actions recurring-delete-actions">
          <button ref={cancelRecurringDelete} type="button" disabled={busy} onClick={() => setRecurringDeletion(null)}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => {
            if ("task" in recurringDeletion) void deleteTask(recurringDeletion.task, recurringDeletion.closeEditor, "occurrence", recurringDeletion.occurrenceDay);
            else void bulk("delete", recurringDeletion.tasks, "occurrence");
          }}>Delete this occurrence</button>
          <button type="button" className="danger" disabled={busy} onClick={() => {
            if ("task" in recurringDeletion) void deleteTask(recurringDeletion.task, recurringDeletion.closeEditor, "series", recurringDeletion.occurrenceDay);
            else void bulk("delete", recurringDeletion.tasks, "series");
          }}>Delete entire series</button>
        </div>
      </Modal> : null}
    </main>
    </JiraWebAccess.Provider>
  );
}
