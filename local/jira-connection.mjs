import { configurationId, configuredBoardId, helperProtocolVersion, settings } from "../config/settings.mjs";
import { JiraApi } from "./jira-api.mjs";
import { JiraWorkspace } from "./jira-workspace.mjs";
import { loadApiToken, saveApiToken, validateApiToken } from "./jira-credentials.mjs";
import { CORE_JIRA_FIELDS, jiraError } from "../lib/jira-fields.mjs";

export class JiraConnection {
  constructor({ loadToken = loadApiToken, saveToken = saveApiToken, createClient = (token) => new JiraApi(token), workspace = new JiraWorkspace(), autoSync = true } = {}) {
    this.loadToken = loadToken; this.saveToken = saveToken; this.createClient = createClient; this.workspace = workspace; this.autoSync = autoSync;
    this.client = null; this.bootChecked = false; this.hasCredential = false; this.credentialSource = null;
    this.sessionCredential = null; this.connectionError = null;
    this.connecting = null; this.syncing = null; this.refreshing = false; this.syncTimer = null;
    this.generation = 0; this.paused = false;
    this.phase = "disconnected"; this.message = "Connect Jira once to enable offline tasks and automatic sync.";
  }
  publicStatus() {
    const profile = this.workspace.profile;
    return {
      protocolVersion: helperProtocolVersion, configId: configurationId,
      connected: Boolean(this.client) && this.phase === "connected", availableOffline: this.workspace.available,
      phase: this.phase, message: this.message, connectionError: this.connectionError, paused: this.paused, syncing: Boolean(this.syncing),
      account: profile?.identity.emailAddress || this.client?.identity?.emailAddress || null,
      accountId: profile?.identity.accountId || this.client?.identity?.accountId || null,
      accountDisplayName: profile?.identity.displayName || null,
      baseUrl: profile?.baseUrl || this.client?.baseUrl || null, cloudId: profile?.cloudId || this.client?.cloudId || null,
      boardId: configuredBoardId, metadata: profile?.metadata || null,
      editorSchemas: Object.fromEntries(Object.entries(this.workspace.state.createContexts).map(([key, context]) => [key, context.fields.filter((field) => CORE_JIRA_FIELDS.includes(field.fieldId))])),
      hasCredential: this.hasCredential, credentialSource: this.credentialSource, queue: this.workspace.queueSummary(),
    };
  }
  async status() {
    await this.workspace.load();
    if (!this.bootChecked) {
      this.bootChecked = true;
      const generation = this.generation;
      try {
        const saved = await this.loadToken();
        if (this.generation !== generation) return this.publicStatus();
        this.hasCredential = Boolean(saved); this.credentialSource = saved?.source || null;
        if (saved && this.workspace.state.lastSyncedAt) {
          this.phase = "cached"; this.message = "Jira sync runs when you save Jira changes or click Sync now.";
          this.kick();
        } else if (saved) {
          // The first connection needs a snapshot to populate the offline board.
          void this.tick().catch(() => {});
        }
      } catch (error) { this.phase = "error"; this.message = error.message; }
    }
    return this.publicStatus();
  }
  kick() {
    if (!this.autoSync || this.paused || this.connecting || this.syncing || !this.hasCredential) return;
    clearTimeout(this.syncTimer);
    this.syncTimer = null;
    const next = this.workspace.nextSyncAt();
    if (!Number.isFinite(next)) return;
    // A queued workflow change is uploadable only after its Undo period ends.
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      void this.tick({ refresh: false }).catch(() => {});
    }, Math.max(0, next - Date.parse(this.workspace.now())));
    this.syncTimer.unref();
  }
  async connect(payload = {}) {
    if (this.connecting) {
      if (!payload.apiToken) return this.connecting;
      // Do not discard a newly pasted token in favour of a startup attempt.
      await this.connecting.catch(() => {});
    }
    this.bootChecked = true; this.paused = false;
    const generation = ++this.generation;
    this.connectionError = null;
    this.phase = "connecting"; this.message = "Connecting to Jira…";
    this.connecting = (async () => {
      await this.workspace.load();
      const saved = payload.apiToken ? { token: validateApiToken(payload.apiToken), source: "entered for this session" } : this.sessionCredential || await this.loadToken();
      if (!saved) throw jiraError("Add your Jira API token to config/credentials.json or enter it in Connect Jira.", 401);
      const client = this.createClient(saved.token); await client.initialise();
      if (generation !== this.generation) throw jiraError("The Jira connection was cancelled.", 409);
      if (payload.apiToken && payload.remember === true) { await this.saveToken(saved.token); saved.source = "saved on this device"; }
      await this.workspace.run(() => this.workspace.prime(client));
      if (generation !== this.generation) throw jiraError("The Jira connection was cancelled.", 409);
      if (this.client) this.client.active = false;
      if (payload.apiToken) this.sessionCredential = { ...saved };
      this.client = client; this.hasCredential = true; this.credentialSource = saved.source;
      this.phase = "connected"; this.message = "Jira connected. Changes sync automatically.";
      return this.publicStatus();
    })().catch((error) => {
      if (generation === this.generation) {
        this.connectionError = error.message;
        this.phase = this.workspace.available ? "offline" : "error";
        this.message = error.status === 401 || error.status === 403 ? error.message : this.workspace.available ? "Offline. Changes are saved here and will sync when Jira is reachable." : error.message;
        if (error.status === 401 || /only accepts/.test(error.message)) { this.phase = "error"; this.paused = true; }
      }
      if (!this.workspace.available) throw error;
      return this.publicStatus();
    }).finally(() => {
      if (generation !== this.generation) return;
      this.connecting = null;
      if (this.client && this.phase === "connected") this.kick();
    });
    return this.connecting;
  }
  disconnect() {
    this.generation++; this.paused = true; this.bootChecked = true;
    clearTimeout(this.syncTimer); this.syncTimer = null;
    if (this.client) { this.client.active = false; this.client.authorization = ""; }
    this.client = null; this.connecting = null; this.sessionCredential = null; this.connectionError = null;
    if (this.credentialSource === "entered for this session") { this.hasCredential = false; this.credentialSource = null; }
    this.phase = "paused"; this.message = "Sync paused. You can work offline; reconnect Jira to upload your saved changes.";
    return this.publicStatus();
  }
  async tick({ refresh = true } = {}) {
    await this.workspace.load();
    if (this.paused) return;
    if (this.syncing) {
      if (!refresh || this.refreshing) return this.syncing;
      await this.syncing;
      return this.tick({ refresh });
    }
    if (!refresh && this.workspace.nextSyncAt() > Date.parse(this.workspace.now())) { this.kick(); return; }
    clearTimeout(this.syncTimer);
    this.syncTimer = null;
    this.refreshing = refresh || !this.workspace.state.lastSyncedAt;
    this.syncing = (async () => {
      if (this.connecting) await this.connecting;
      if (!this.paused && (!this.client || this.phase !== "connected")) await this.connect();
      const client = this.client;
      if (this.paused || !client || this.phase !== "connected") return false;
      try {
        await this.workspace.synchronize(client, { refresh: this.refreshing });
        if (client === this.client) { this.connectionError = null; this.phase = "connected"; this.message = "Jira connected. Changes sync automatically."; }
        return true;
      } catch (error) {
        if (client === this.client) {
          this.connectionError = error.message;
          this.phase = "offline"; this.message = "Changes are saved here. Click Sync now to try again.";
          if (error.status === 401 || /only accepts/.test(error.message)) { this.paused = true; this.phase = "error"; this.message = error.message; }
        }
        return false;
      }
    })();
    let completed;
    try { completed = await this.syncing; return completed; }
    finally {
      this.syncing = null;
      this.refreshing = false;
      // Drain any remaining batch or an edit saved during this sync. A failed
      // connection waits for a new edit, a network recovery event, or Sync now.
      if (completed) this.kick();
    }
  }
  get activeClient() { return this.phase === "connected" && !this.paused ? this.client : null; }
  async clientForRead() {
    if (this.phase === "cached" || this.connecting) await this.connect();
    return this.activeClient;
  }
  async command(action, payload = {}) {
    await this.workspace.load();
    if (action === "queue") return { ...this.publicStatus(), ...this.workspace.snapshot() };
    if (action === "issues" && (payload.refresh === true || payload.retryPending === true)) {
      await this.tick({ refresh: payload.refresh === true });
    }
    if (!this.workspace.available) {
      if (this.connecting) await this.connecting;
      if (!this.workspace.available) throw jiraError(`Connect Jira as ${settings.email} once before working offline.`, 503);
    }
    let client = this.activeClient;
    if (!client && action === "queue-retry" && payload.confirm === true &&
      this.workspace.state.queue.some((entry) => entry.id === payload.id && entry.status === "uncertain" && entry.type === "create")) {
      client = await this.clientForRead();
    }
    let result;
    if (action === "issues") return { ...this.publicStatus(), ...this.workspace.snapshot() };
    if (action === "edit-meta") {
      const refresh = payload.refresh === true || (payload.refresh === "missing" && this.workspace.needsEditContext(payload.key));
      const readClient = refresh ? client || await this.clientForRead() : null;
      result = { ...await this.workspace.editContext(payload.key, readClient), offline: !this.activeClient };
    } else if (action === "details") {
      result = { details: await this.workspace.details(payload.key, payload.refresh === true ? client || await this.clientForRead() : null) };
    } else if (action === "create-meta" || action === "attachment-content") {
      const read = (connection) => this.workspace.run(() => action === "create-meta"
        ? this.workspace.createContext(payload, connection)
        : this.workspace.attachment(payload.key, payload.id, connection));
      try { result = await read(client); }
      catch (error) {
        if (error.status !== 503 || client || this.phase !== "cached") throw error;
        result = await read(await this.clientForRead());
      }
    } else {
      result = await this.workspace.run(async () => {
        const queuedBefore = this.workspace.state.queue.length;
        const change = await this.changeWorkspace(action, payload, client);
        if (this.workspace.state.queue.length !== queuedBefore || ["queue-retry", "queue-discard", "undo-board-action"].includes(action)) this.kick();
        return change;
      });
    }
    return { ...this.publicStatus(), ...this.workspace.snapshot(), ...result };
  }
  async changeWorkspace(action, payload, client) {
    if (action === "areas-init") { await this.workspace.initializeAreas(payload); return {}; }
    if (action === "areas-assign") return this.workspace.assignArea(payload);
    if (action === "tags-init") {
      if (!this.workspace.state.tagsMigrated) { await this.workspace.initializeTags(payload); await this.workspace.discoverTags(); }
      return {};
    }
    if (action === "tags-upsert") { await this.workspace.saveTag(payload); return {}; }
    if (action === "tags-delete") { await this.workspace.deleteTag(payload.tagId); return {}; }
    if (action === "tags-assign") { await this.workspace.assignTag(payload); return {}; }
    if (action === "create") return this.workspace.create(payload, client);
    if (action === "update") return this.workspace.update(payload.key, payload);
    if (action === "undo-board-action") { await this.workspace.undoBoardAction(payload); return {}; }
    if (action === "delete") {
      if (payload.confirmDelete !== true) throw jiraError("Confirm deleting this task first.");
      return this.workspace.remove(payload.key);
    }
    if (action === "bulk") {
      if (!["done", "delete"].includes(payload.action) || !Array.isArray(payload.keys) || !payload.keys.length) throw jiraError("Invalid bulk selection.");
      if (payload.action === "delete" && payload.confirmDelete !== true) throw jiraError("Confirm deleting the selected tasks first.");
      const succeeded = [], failed = [];
      for (const key of payload.keys) {
        try { const result = payload.action === "delete" ? await this.workspace.remove(key) : await this.workspace.update(key, { action: "done", undo: payload.undo }); succeeded.push({ ...result, key }); }
        catch (error) { failed.push({ key, error: error.message }); }
      }
      return { succeeded, failed, pending: true };
    }
    if (["comment-add", "comment-edit", "comment-delete", "link-add", "link-delete", "attachment-delete"].includes(action)) return { details: await this.workspace.activity(action, payload.key, payload), pending: true };
    if (action === "attachment-add") return { details: await this.workspace.attach(payload.key, payload), pending: true };
    if (action === "queue-retry") { await this.workspace.retry(payload.id, payload.confirm === true, client); return {}; }
    if (action === "queue-discard") return this.workspace.discard(payload.id, payload.confirm === true);
    throw jiraError("Unknown Jira action.", 404);
  }
}
