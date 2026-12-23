import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { privateDirectory } from "./jira-credentials.mjs";
import { calendarApi, GoogleCalendarMirror, verifySharedCalendar } from "./google-calendar-mirror.mjs";
import { googleEventScope, googleTokenURL, readCalendarCredentials, serviceAccountTokenRequest } from "./google-calendar-credentials.mjs";

const readEventsScope = "https://www.googleapis.com/auth/calendar.events.readonly";
const mirrorScopes = [
  readEventsScope,
  "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
];
const calendarScope = "https://www.googleapis.com/auth/calendar";
const eventReadScopes = [readEventsScope, googleEventScope, calendarScope, calendarScope + ".readonly"];
const listScopes = [mirrorScopes[2], calendarScope + ".calendarlist", calendarScope + ".readonly"];
const eventsURL = (calendarId) => calendarApi + "/calendars/" + encodeURIComponent(calendarId) + "/events";
const fail = (message, status) => Object.assign(new Error(message), { status });
const connectionExpired = () => fail("Google Calendar authorization expired. Upload an active credentials JSON to reconnect.", 401);
const validTokenResponse = (result) => typeof result?.access_token === "string" &&
  /^[\x21-\x7e]+$/.test(result.access_token) && Number.isFinite(result.expires_in) && result.expires_in > 0;
const grantedScopes = (result) => new Set(typeof result.scope === "string" ? result.scope.split(/\s+/) : []);

function checkCancellation(signal) {
  if (signal.aborted) throw fail("The Google Calendar request was cancelled.", 409);
}

function parseClient(value) {
  const clientId = value?.installed?.client_id;
  const clientSecret = value?.installed?.client_secret;
  if (typeof clientId !== "string" || !/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId) ||
      (clientSecret !== undefined && (typeof clientSecret !== "string" || !/^[\w-]{1,250}$/.test(clientSecret)))) {
    throw fail("Choose the JSON file for a Google OAuth Desktop app client.", 400);
  }
  return { clientId, clientSecret };
}

function isDay(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

function isTimestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function eventLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (url.hostname === "calendar.google.com" || (url.hostname === "www.google.com" && url.pathname.startsWith("/calendar/")))) return url.href;
  } catch { /* Google may omit the event link. */ }
}

function readEvent(event) {
  const allDay = isDay(event.start?.date) && isDay(event.end?.date);
  const start = allDay ? event.start.date : event.start?.dateTime;
  const end = allDay ? event.end.date : event.end?.dateTime;
  if (!event.id || event.status === "cancelled" ||
      (!allDay && (!isTimestamp(start) || !isTimestamp(end))) || Date.parse(end) < Date.parse(start)) return null;
  return { id: String(event.id), title: String(event.summary || "Busy").slice(0, 500), start, end, allDay, url: eventLink(event.htmlLink) };
}

export class GoogleCalendar {
  constructor({ directory = privateDirectory, fetchImpl = fetch } = {}) {
    this.directory = directory;
    this.file = join(directory, "google-calendar.json");
    this.clientFile = join(directory, "google-calendar-client.json");
    this.mirror = new GoogleCalendarMirror(directory);
    this.mirrorController = new AbortController();
    this.mirrorWork = Promise.resolve();
    this.fetch = fetchImpl;
    this.connection = null;
    this.access = null;
    this.pending = null;
    this.controller = new AbortController();
    this.message = "";
    this.refreshing = null;
    this.exchange = null;
  }

  load() {
    this.loaded ||= Promise.all([
      this.readSaved(this.file).then((value) => { this.connection = value; }),
      this.readSaved(this.clientFile).then((value) => { this.savedClient = value; }),
    ]);
    return this.loaded;
  }

  async readSaved(file) {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw fail("The saved Google Calendar connection could not be read.", 500);
    }
  }

  async writeSaved(file, value) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temp = file + ".tmp";
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await rename(temp, file);
  }

  async save(connection) {
    await this.writeSaved(this.file, connection);
    this.connection = connection;
  }

  async saveClient({ clientId, clientSecret }) {
    const saved = { clientId, clientSecret };
    await this.writeSaved(this.clientFile, saved);
    this.savedClient = saved;
  }

  availableClient() {
    const saved = this.connection?.clientId ? this.connection : this.savedClient;
    const clientId = saved?.clientId || process.env.PJB_GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = saved?.clientId ? saved.clientSecret : process.env.PJB_GOOGLE_OAUTH_CLIENT_SECRET;
    if (!clientId) return null;
    return { installed: { client_id: clientId, client_secret: clientSecret } };
  }

  async status() {
    await this.load();
    if (this.pending?.expires <= Date.now()) {
      this.pending = null;
      this.message = "The sign-in window expired. Start again to connect.";
    }
    if (this.connection?.mirrorEnabled) await this.mirror.load();
    return {
      connected: Boolean(this.connection), canSignIn: Boolean(this.availableClient()),
      credentialType: this.connection ? this.connection.credentialType || "oauth" : null,
      canMirror: Boolean(this.connection?.mirrorAccount), mirrorEnabled: Boolean(this.connection?.mirrorEnabled),
      mirrorPending: Boolean(this.connection?.mirrorEnabled && this.mirror.pending(this.connection.mirrorAccount)),
      authorizing: Boolean(this.pending || this.exchange), message: this.message,
    };
  }

  async start(client, port, { mirror = false } = {}) {
    const signal = this.controller.signal;
    await this.load();
    checkCancellation(signal);
    if (this.exchange) throw fail("Wait for the current sign-in to finish.", 409);
    const config = client ?? this.availableClient();
    if (!config) throw fail("Choose your Google Desktop OAuth client JSON to set up browser sign-in.", 400);
    const credential = parseClient(config);
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const redirect = `http://127.0.0.1:${port}/api/calendar/callback`;
    this.pending = { ...credential, state, verifier, redirect, mirror: mirror === true, expires: Date.now() + 10 * 60 * 1000 };
    this.message = "";
    const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorization.search = new URLSearchParams({
      client_id: credential.clientId, response_type: "code", scope: mirror ? mirrorScopes.join(" ") : readEventsScope,
      redirect_uri: redirect, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), state,
      access_type: "offline", prompt: "consent select_account",
    }).toString();
    return { url: authorization.href };
  }

  async request(url, init, signal) {
    checkCancellation(signal);
    let response;
    try {
      response = await this.fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
    } catch {
      checkCancellation(signal);
      throw fail("Could not reach Google Calendar. Try again.", 502);
    }
    checkCancellation(signal);
    return response;
  }

  async token(credential, fields, signal) {
    const response = await this.request(googleTokenURL, {
      method: "POST",
      body: new URLSearchParams({
        client_id: credential.clientId,
        ...(credential.clientSecret ? { client_secret: credential.clientSecret } : {}),
        ...fields,
      }),
    }, signal);
    const result = await response.json().catch(() => null);
    checkCancellation(signal);
    if (result?.error === "invalid_grant") throw connectionExpired();
    if (!response.ok || !validTokenResponse(result) ||
        (result.scope && !eventReadScopes.some((scope) => grantedScopes(result).has(scope)))) {
      throw fail("Google could not authorize this Calendar connection. Check the JSON file and its Calendar permissions.", 502);
    }
    return result;
  }

  async finish(params) {
    const pending = this.pending;
    if (!pending || pending.expires < Date.now() || params.get("state") !== pending.state) {
      throw fail("This Google sign-in session expired or did not match. Start again in Personal Jira Board.", 400);
    }
    const signal = this.controller.signal;
    this.pending = null;
    this.exchange = (async () => {
      const code = params.get("code");
      if (!code || params.has("error")) throw fail("Google Calendar access was not granted.", 400);
      const result = await this.token(pending, {
        code, code_verifier: pending.verifier, redirect_uri: pending.redirect, grant_type: "authorization_code",
      }, signal);
      if (!result.refresh_token) throw fail("Google did not grant continued Calendar access. Connect again and approve access.", 400);
      let mirrorAccount;
      if (pending.mirror) {
        const granted = new Set(result.scope?.split(/\s+/) || []);
        if (!mirrorScopes.every((scope) => granted.has(scope))) {
          throw fail("Approve the Google Calendar permissions for task sync, then try again.", 403);
        }
        mirrorAccount = await this.mirror.identifyAccount(pending.clientId, (url) => this.request(url, {
          headers: { Authorization: `Bearer ${result.access_token}` },
        }, signal));
      }
      checkCancellation(signal);
      this.mirrorController.abort();
      await this.mirrorWork;
      checkCancellation(signal);
      await this.saveClient(pending);
      await this.save({
        clientId: pending.clientId, clientSecret: pending.clientSecret, refreshToken: result.refresh_token,
        ...(mirrorAccount ? { mirrorAccount, mirrorEnabled: true } : {}),
      });
      if (!signal.aborted) {
        this.mirrorController = new AbortController();
        this.access = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 };
        this.message = "";
      }
    })();
    try { await this.exchange; }
    catch (error) { this.message = error.message; throw error; }
    finally { this.exchange = null; }
  }

  async refreshConnection(credential, signal) {
    if (credential.credentialType !== "service_account") {
      return this.token(credential, { grant_type: "refresh_token", refresh_token: credential.refreshToken }, signal);
    }
    const response = await this.request(googleTokenURL, { method: "POST", body: serviceAccountTokenRequest(credential) }, signal);
    const result = await response.json().catch(() => null);
    checkCancellation(signal);
    if (!response.ok || !validTokenResponse(result)) {
      const retryable = response.status === 429 || response.status >= 500;
      throw fail(retryable ? "Google Calendar authorization is temporarily unavailable. Try again."
        : "Google could not authorize this service account. Check the key and upload an active JSON key.", retryable ? response.status : 401);
    }
    return result;
  }

  async configure(value, { calendarId } = {}) {
    const signal = this.controller.signal;
    await this.load();
    checkCancellation(signal);
    if (this.exchange) throw fail("Wait for the current Google Calendar setup to finish.", 409);
    const credential = readCalendarCredentials(value, calendarId);
    this.pending = null;
    this.exchange = (async () => {
      const result = await this.refreshConnection(credential, signal);
      const send = (url) => this.request(url, { headers: { Authorization: `Bearer ${result.access_token}` } }, signal);
      let mirrorAccount;
      if (credential.credentialType === "service_account") {
        await verifySharedCalendar(credential.calendarId, send);
      } else {
        const granted = grantedScopes(result);
        if (!granted.has(calendarScope) && !(granted.has(mirrorScopes[1]) &&
          listScopes.some((scope) => granted.has(scope)) && eventReadScopes.some((scope) => granted.has(scope)))) {
          throw fail("This authorized-user JSON needs Calendar event read, app-created calendar, and calendar list read permissions.", 403);
        }
        mirrorAccount = await this.mirror.identifyAccount(credential.clientId, send);
      }
      this.mirrorController.abort();
      await this.queueMirror(async () => {
        try {
          checkCancellation(signal);
          if (credential.credentialType === "service_account") {
            mirrorAccount = await this.mirror.identifySharedCalendar(credential.calendarId);
          }
          checkCancellation(signal);
          await this.save({ ...credential, mirrorAccount, mirrorEnabled: true });
          checkCancellation(signal);
          this.access = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 };
          this.message = "";
        } finally { if (!signal.aborted) this.mirrorController = new AbortController(); }
      });
    })();
    try { await this.exchange; }
    finally { this.exchange = null; }
    return this.status();
  }

  async accessToken(signal) {
    if (this.access?.expires > Date.now() + 60000) return this.access.token;
    const connection = this.connection;
    if (!connection) throw fail("Connect Google Calendar first.", 409);
    if (!this.refreshing) {
      const refreshed = this.refreshConnection(connection, signal)
        .then((result) => {
          if (connection !== this.connection || signal.aborted) throw fail("The Google Calendar connection changed.", 409);
          this.access = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 };
          return result.access_token;
        }).finally(() => { if (this.refreshing === refreshed) this.refreshing = null; });
      this.refreshing = refreshed;
    }
    return this.refreshing;
  }

  async events({ from, to }) {
    const signal = this.controller.signal;
    await this.load();
    checkCancellation(signal);
    if (!isTimestamp(from) || !isTimestamp(to) || Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 49 * 86400000) {
      throw fail("Choose a calendar range of up to 49 days.", 400);
    }
    const connection = this.connection;
    const token = await this.accessToken(signal);
    if (connection !== this.connection) throw fail("The Google Calendar connection changed.", 409);
    const shared = connection?.calendarId;
    const url = new URL(eventsURL(shared || "primary"));
    url.search = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime",
      maxResults: "2500", fields: "nextPageToken,items(id,summary,start,end,htmlLink,status" +
        (shared ? ",extendedProperties/private" : "") + ")" }).toString();
    const events = [];
    for (let page = 0; page < 4; page++) {
      const response = await this.request(url, { headers: { Authorization: `Bearer ${token}` } }, signal);
      if (response.status === 401) { this.access = null; throw connectionExpired(); }
      if (shared && (response.status === 403 || response.status === 404)) {
        throw fail("Google Calendar cannot access the shared calendar. Check its Calendar ID and sharing permissions.", 403);
      }
      if (!response.ok) throw fail("Google Calendar events are temporarily unavailable.", 502);
      const result = await response.json();
      checkCancellation(signal);
      for (const raw of result.items || []) {
        if (shared && raw.id && raw.extendedProperties?.private?.personalJiraBoard === raw.id) continue;
        const event = readEvent(raw);
        if (event) events.push(event);
      }
      if (!result.nextPageToken) return { events };
      url.searchParams.set("pageToken", result.nextPageToken);
    }
    return { events, truncated: true };
  }

  queueMirror(work) {
    const result = this.mirrorWork.then(work);
    this.mirrorWork = result.catch(() => {});
    return result;
  }

  async setMirroring(enabled) {
    if (typeof enabled !== "boolean") throw fail("Choose whether to sync tasks to Google Calendar.", 400);
    if (!enabled) this.mirrorController.abort();
    return this.queueMirror(async () => {
      await this.load();
      if (enabled && !this.connection?.mirrorAccount) {
        throw fail("Upload a credentials JSON with Google Calendar task sync permissions.", 403);
      }
      if (this.connection && Boolean(this.connection.mirrorEnabled) !== enabled) {
        await this.save({ ...this.connection, mirrorEnabled: enabled });
      }
      if (enabled) this.mirrorController = new AbortController();
      return this.status();
    });
  }

  async reconcileTasks(payload) {
    return this.queueMirror(async () => {
      await this.load();
      const account = this.connection?.mirrorAccount;
      const calendarId = this.connection?.calendarId;
      if (!account || !this.connection.mirrorEnabled || this.mirrorController.signal.aborted) {
        return { changed: 0, pending: false, mirrorEnabled: false };
      }
      const signal = AbortSignal.any([this.controller.signal, this.mirrorController.signal]);
      let token;
      const result = await this.mirror.reconcile(account, payload, async (url, init = {}) => {
        checkCancellation(signal);
        token ||= await this.accessToken(this.controller.signal);
        const response = await this.request(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }, signal);
        if (response.status === 401) {
          this.access = null;
          throw connectionExpired();
        }
        return response;
      }, { calendarId });
      return { ...result, mirrorEnabled: true };
    });
  }

  async disconnect() {
    await this.load();
    if (this.connection?.clientId && !this.savedClient) await this.saveClient(this.connection);
    this.pending = null;
    this.access = null;
    this.connection = null;
    this.controller.abort();
    this.mirrorController.abort();
    await this.exchange?.catch(() => {});
    await this.mirrorWork;
    this.controller = new AbortController();
    this.mirrorController = new AbortController();
    await rm(this.file, { force: true });
    this.connection = null;
    this.message = "";
    return { connected: false };
  }
}
