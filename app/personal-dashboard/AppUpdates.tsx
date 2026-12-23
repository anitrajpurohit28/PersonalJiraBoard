"use client";
import { useEffect, useRef, useState } from "react";
import { TaskModal } from "./TaskModal";
import { requestJson } from "./api";
import updateSettings from "../../config/updates.json";

type InstallRequest = { jobId: string; phase: "waiting" | "installing" | "failed"; expiresAt: number };
type Progress = { phase: "downloading" | "verifying"; percent?: number };
type UpdateStatus = { currentVersion: string; development: boolean; canInstall: boolean; candidate: { version: string } | null; releasePage: string; accessRequired?: boolean; githubAccessSaved?: boolean; message?: string; jobId?: string; readyVersion?: string; lastUpdate?: { jobId?: string; version?: string; ok: boolean; error?: string }; progress?: Progress | null; installRequest?: InstallRequest | null };
type NativeUpdates = { webkit?: { messageHandlers?: { taskUpdates?: { postMessage: (id: string) => void } } }; chrome?: { webview?: { postMessage: (value: unknown) => void } } };
function updateCommand(action: string, payload: Record<string, unknown> = {}) {
  return requestJson("/api/app-updates", { method: "POST", body: JSON.stringify({ action, ...payload }) });
}

export function AppUpdates() {
  const [open, setOpen] = useState(false), [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false), [phase, setPhase] = useState(""), [error, setError] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [remember, setRemember] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installed, setInstalled] = useState(false);
  const nativeJob = useRef<string | null>(null);
  const releasePage = status?.releasePage || `https://github.com/${updateSettings.repository}/releases`;
  useEffect(() => {
    const failed = (event: Event) => {
      const jobId = nativeJob.current;
      nativeJob.current = null;
      if (jobId) void updateCommand("fail", { jobId }).catch(() => {});
      setInstalling(null); setBusy(false); setPhase(""); setError(String((event as CustomEvent).detail || "The installer could not start. Try again."));
    };
    window.addEventListener("personal-jira-update-error", failed);
    return () => window.removeEventListener("personal-jira-update-error", failed);
  }, []);
  useEffect(() => {
    const host = window as Window & NativeUpdates;
    const macBridge = host.webkit?.messageHandlers?.taskUpdates;
    const windowsBridge = host.chrome?.webview;
    if (!macBridge && !windowsBridge) return;
    const lifecycle = new AbortController();
    let timer: number | undefined;

    function schedule(request?: InstallRequest, delay = 0) {
      window.clearTimeout(timer);
      if (!lifecycle.signal.aborted) timer = window.setTimeout(() => void listen(request), delay);
    }

    async function listen(remembered?: InstallRequest) {
      if (lifecycle.signal.aborted || nativeJob.current) return;
      try {
        const installRequest = remembered ?? (await requestJson("/api/app-updates?wait=install", { signal: lifecycle.signal }) as UpdateStatus).installRequest;
        if (lifecycle.signal.aborted) return;
        if (installRequest?.phase !== "waiting" || installRequest.expiresAt <= Date.now()) {
          schedule();
          return;
        }
        const editing = [...document.querySelectorAll("dialog[open]")].some((item) => item.getAttribute("aria-label") !== "Application updates");
        if (editing || document.querySelector(".bulk-bar[aria-busy=true]")) {
          schedule(installRequest, 1500);
          return;
        }
        const { jobId } = installRequest;
        if (!(await updateCommand("claim", { jobId })).claimed) { schedule(undefined, 1000); return; }
        nativeJob.current = jobId;
        try {
          if (macBridge) macBridge.postMessage(jobId);
          else windowsBridge?.postMessage({ type: "app-update-install", jobId });
        } catch (error) {
          window.dispatchEvent(new CustomEvent("personal-jira-update-error", { detail: (error as Error).message }));
        }
      } catch { schedule(undefined, 3000); }
    }

    const resume = () => schedule(undefined, 1000);
    window.addEventListener("personal-jira-update-error", resume);
    void listen();
    return () => {
      lifecycle.abort();
      window.clearTimeout(timer);
      window.removeEventListener("personal-jira-update-error", resume);
    };
  }, []);

  useEffect(() => {
    if (!busy || (!installing && !phase.startsWith("Downloading"))) return;
    let cancelled = false, polling = false;
    const deadline = Date.now() + 5 * 60 * 1000;
    let requestExpiresAt: number | undefined;
    const finish = (update?: UpdateStatus, message?: string) => {
      setBusy(false); setPhase(""); setInstalling(null); setProgress(null);
      if (message) setError(message);
      else if (update) { setStatus(update); setInstalled(true); }
    };
    async function poll() {
      if (polling || cancelled) return;
      polling = true;
      try {
        const next = await requestJson("/api/app-updates", { signal: AbortSignal.timeout(4000) }) as UpdateStatus;
        if (cancelled) return;
        if (!installing) { setProgress(next.progress || null); return; }
        if (next.lastUpdate?.jobId === installing) {
          finish(next, next.lastUpdate.ok ? undefined : next.lastUpdate.error || "The update did not finish.");
          return;
        }
        if (next.installRequest?.jobId === installing) {
          if (next.installRequest.phase === "failed") { finish(undefined, "The installer could not start. Check for updates and try again."); return; }
          requestExpiresAt = next.installRequest.phase === "waiting" ? next.installRequest.expiresAt : undefined;
        }
      } catch { /* Keep showing progress while the board server restarts. */ }
      finally {
        polling = false;
        if (!cancelled && installing) {
          if (requestExpiresAt && requestExpiresAt <= Date.now()) finish(undefined, "The desktop app did not accept the request. Save and close any open task editor and check for updates again.");
          else if (Date.now() > deadline) finish(undefined, "Check the desktop app for the installation result.");
        }
      }
    }
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [busy, installing, phase]);

  async function action(action: "check" | "prepare" | "forget", access?: { githubToken: string; remember: boolean }) {
    setBusy(true);
    setError("");
    setProgress(null);
    setInstalled(false);
    setPhase(action === "check" ? "Checking for updates…" : action === "forget" ? "Clearing saved GitHub access…" : "Downloading and verifying the update… This can take a few minutes.");
    try {
      const next = await updateCommand(action, { version: status?.candidate?.version, ...access });
      setStatus(action === "forget" ? { ...next, message: "GitHub access cleared. Choose Check again to check for updates." } : next);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to check for updates.");
      if (action === "check") {
        const saved = await requestJson("/api/app-updates").catch(() => null);
        if (saved) setStatus(saved);
      }
    } finally { setBusy(false); setPhase(""); setProgress(null); }
  }
  async function install() {
    if (!status?.jobId) return;
    setError(""); setBusy(true); setPhase("Installing and restarting Personal Jira Board…");
    try {
      await updateCommand("install", { jobId: status.jobId });
      setInstalling(status.jobId);
    } catch (error) { setError((error as Error).message); setBusy(false); setPhase(""); }
  }
  const progressLabel = progress?.phase === "verifying" ? "Verifying and preparing the update…" : phase;
  const percent = progress?.phase === "downloading" ? progress.percent : undefined;
  return <>
    <button type="button" className="layout-toggle" onClick={() => { setOpen(true); void action("check"); }}>Update</button>
    {open ? <TaskModal title="Application updates" busy={busy} onClose={() => { setOpen(false); setGithubToken(""); setRemember(false); }}>
      <div className="app-updates" aria-live="polite">
        {status ? <p>Version {status.currentVersion}{status.development ? " · Local build" : ""}</p> : null}
        {busy ? <div className="update-progress">
          <div role="status"><span aria-hidden="true" className="update-spinner" />{progressLabel}</div>
          <progress aria-label="Update progress" max={100} value={percent} />
          {percent !== undefined ? <small>{percent}% downloaded</small> : null}
          {installing ? <small>Keep this page open. If a task editor is open in the desktop app, close it to finish saving your edits.</small> : null}
        </div> : null}
        {installed ? <><p role="status">Version {status?.lastUpdate?.version || status?.currentVersion} installed.</p><button type="button" className="primary" onClick={() => window.location.reload()}>Reload board</button></> : null}
        {error ? <p role="alert" className="notice error">{error}</p> : status?.lastUpdate?.ok === false ? <p role="alert" className="notice error">The previous update did not finish: {status.lastUpdate.error}</p> : null}
        {!busy && status && !error && !installed ? <>
          {status.jobId ? <><p>Version {status.readyVersion} is ready. Personal Jira Board will back up your local work and restart.</p><button className="primary" onClick={() => void install()}>Restart &amp; update</button></>
          : status.candidate ? <><p>Version {status.candidate.version} is available.</p>{status.canInstall ? <button className="primary" onClick={() => void action("prepare")}>Download update</button> : <p>Download the desktop package for this computer. <a href={`${status.releasePage}/tag/v${status.candidate.version}`} target="_blank" rel="noreferrer">Download desktop release</a></p>}</>
          : <p>{status.message || "You are up to date."}</p>}
        </> : null}
        {!busy && status?.accessRequired ? <form className="update-access-form" onSubmit={(event) => {
          event.preventDefault();
          const token = githubToken.trim();
          if (token) void action("check", { githubToken: token, remember });
          setGithubToken("");
        }}>
          <label>GitHub access token<input type="password" value={githubToken} onChange={(event) => setGithubToken(event.target.value)} maxLength={512} autoComplete="off" required /></label>
          <p>Use a fine-grained token with Contents set to Read-only for this repository. <a href="https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token" target="_blank" rel="noreferrer">Create a GitHub token</a></p>
          <label className="remember-update-access"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Remember on this device</label>
          <div><button type="submit" className="primary" disabled={!githubToken.trim()}>Check with token</button></div>
        </form> : null}
        {!busy && !installed && (!status?.jobId || error) ? <button onClick={() => void action("check")}>Check again</button> : null}
        {!busy && status?.githubAccessSaved && !status.jobId ? <button onClick={() => void action("forget")}>Forget GitHub access</button> : null}
        {!busy && (error || status?.accessRequired) ? <p><a href={releasePage} target="_blank" rel="noreferrer">Open GitHub Releases</a></p> : null}
      </div>
    </TaskModal> : null}
  </>;
}
