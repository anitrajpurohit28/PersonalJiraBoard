import type { JiraSession, SyncEntry } from "./task-types";

export const needsSyncAttention = (entry: SyncEntry) => ["conflict", "failed", "uncertain"].includes(entry.status);

export function boardSyncStatus(session: JiraSession | null, refreshing: boolean, failure: string) {
  if (session?.syncMode === "local") return { label: "Local Mode on", tone: "waiting" };
  if (session?.syncMode === "held") return { label: "Sync on hold", tone: "waiting" };
  if (failure || session?.queue?.attention || session?.phase === "error" || session?.phase === "unavailable") {
    return { label: "Needs attention", tone: "attention" };
  }
  if (!session) return { label: "Checking Jira…", tone: "waiting" };
  if (session.phase === "connecting") return { label: "Connecting to Jira…", tone: "waiting" };
  if (refreshing || session.syncing) return { label: "Syncing with Jira…", tone: "waiting" };
  if (session.queue?.pending || session.availableOffline && !session.connected && session.phase !== "cached") {
    return { label: "Saved on this device", tone: "waiting" };
  }
  if (session.connected || session.phase === "cached") return { label: session.queue?.lastSyncedAt ? "Synced to Jira" : "Jira connected", tone: "connected" };
  return { label: "Jira offline", tone: "disconnected" };
}
