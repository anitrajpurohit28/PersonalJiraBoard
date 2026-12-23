import { readFile, writeFile, mkdir, cp, chmod, rm, open, rename } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { EventEmitter, once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import updateSettings from '../config/updates.json' with { type: 'json' };
import build from '../config/build-info.json' with { type: 'json' };
import { configurationId, storageNamespace, localSettings } from '../config/settings.mjs';
import { compareVersions, releaseUrl, validateManifest, validateRepository } from '../lib/update-manifest.mjs';
import { appSupport, updateRoot, accountPath } from './update-paths.mjs';
import { taskStorageDirectory } from './storage-paths.mjs';
import { runUpdateCommand as run, extractUpdateArchive } from './update-process.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const redirectHosts = new Set(['github.com', 'api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
export async function githubFetch(url, { fetcher = fetch, signal = AbortSignal.timeout(600000), token, accept = 'application/vnd.github+json' } = {}) {
  const original = new URL(url);
  for (let redirects = 0; redirects < 6; redirects++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !redirectHosts.has(parsed.hostname)) throw new Error('Untrusted update download address.');
    const headers = { Accept: accept, 'User-Agent': 'PersonalJiraBoard-Updater' };
    // Redirected asset downloads use their signed URL instead of the GitHub token.
    if (token && parsed.origin === 'https://api.github.com' && parsed.href === original.href) headers.Authorization = `Bearer ${token}`;
    const response = await fetcher(parsed.href, { redirect: 'manual', signal, headers });
    if (!redirectStatuses.has(response.status)) return response;
    const location = response.headers.get('location'); await response.body?.cancel();
    if (!location) throw new Error('Invalid update redirect.'); url = new URL(location, parsed).href;
  }
  throw new Error('Too many update redirects.');
}
export async function downloadVerified(response, destination, asset, onProgress = () => {}) {
  if (!response.ok || !response.body) throw new Error('The update could not be downloaded.');
  const handle = await open(destination, 'wx', 0o600), hash = createHash('sha256'); let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length; if (size > asset.size) throw new Error('The update package has an unexpected size.');
      hash.update(chunk); await handle.writeFile(chunk);
      onProgress(size);
    }
    if (size !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('Update checksum verification failed. Please download it again.');
  } catch (error) { await handle.close(); await rm(destination, { force: true }); throw error; }
  await handle.close();
}
async function jsonResponse(response, max = 1000000) {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Could not read the release information from GitHub (HTTP ${response.status}).`);
  }
  let bytes = 0; const chunks = [];
  for await (const chunk of response.body) { bytes += chunk.length; if (bytes > max) throw new Error('The release information is too large.'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function validateGitHubToken(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(value.trim())) throw new Error('Enter a valid GitHub personal access token.');
  return value.trim();
}
function releaseAssetApi(base, release, name) {
  const id = release.assets?.find((asset) => asset.name === name)?.id;
  if (!Number.isSafeInteger(id) || id < 1) throw new Error(`This release is missing ${name}.`);
  return `${base}/assets/${id}`;
}
export class AppUpdater {
  constructor({
    fetcher = fetch, current = build, repository = updateSettings.repository,
    platform = process.env.PJB_UPDATE_PLATFORM || `${process.platform}-${process.arch}`,
    accessFile = path.join(updateRoot, 'github-release-access.json'),
  } = {}) {
    this.fetcher = fetcher; this.current = current; this.repository = validateRepository(repository); this.platform = platform;
    this.releasePage = `https://github.com/${this.repository}/releases`;
    this.accessFile = accessFile; this.githubToken = null; this.githubAccessSaved = false;
    this.candidate = null; this.preparing = false; this.progress = null;
    this.ready = null; this.installRequest = null;
    this.installEvents = new EventEmitter();
  }
  status() {
    let lastUpdate = null;
    try { lastUpdate = JSON.parse(readFileSync(path.join(updateRoot, 'last-result.json'), 'utf8')); } catch { /* No previous update. */ }
    return {
      lastUpdate, currentVersion: this.current.version, development: this.current.development, platform: this.platform,
      canInstall: Boolean(process.env.PJB_UPDATE_TARGET && process.env.PJB_NATIVE_PID),
      releasePage: this.releasePage, githubAccessSaved: this.githubAccessSaved,
      progress: this.progress, installRequest: this.installRequest,
      candidate: this.candidate ? { version: this.candidate.version } : null,
    };
  }
  async waitForInstall(signal) {
    const waiting = this.installRequest?.phase === 'waiting' && this.installRequest.expiresAt > Date.now();
    if (!waiting) {
      const deadline = AbortSignal.timeout(30_000);
      try {
        await once(this.installEvents, 'waiting', { signal: signal ? AbortSignal.any([deadline, signal]) : deadline });
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
      }
    }
    return this.installRequest;
  }
  async savedToken() {
    if (!this.accessFile) return null;
    try {
      const saved = JSON.parse(await readFile(this.accessFile, 'utf8'));
      this.githubAccessSaved = saved.repository === this.repository;
      return this.githubAccessSaved ? validateGitHubToken(saved.token) : null;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.githubAccessSaved = true;
        throw new Error('Could not read the saved GitHub access. Use Forget GitHub access and enter a new token.');
      }
      this.githubAccessSaved = false;
      return null;
    }
  }
  async rememberToken(token) {
    await mkdir(path.dirname(this.accessFile), { recursive: true, mode: 0o700 });
    const temporary = `${this.accessFile}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ repository: this.repository, token }), { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.accessFile);
    } finally { await rm(temporary, { force: true }); }
    this.githubAccessSaved = true;
  }
  async forget() {
    if (this.accessFile) await rm(this.accessFile, { force: true });
    this.githubToken = null; this.githubAccessSaved = false; this.candidate = null;
    return this.status();
  }
  async publicTag() {
    const url = `${this.releasePage}/latest`;
    const response = await this.fetcher(url, {
      redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'PersonalJiraBoard-Updater' },
    });
    await response.body?.cancel();
    if ([401, 403, 404, 429].includes(response.status)) return null;
    const location = response.headers.get('location');
    if (!redirectStatuses.has(response.status) || !location) throw new Error(`GitHub could not identify the latest release (HTTP ${response.status}).`);
    const target = new URL(location, url);
    if (target.href === this.releasePage) return '';
    const prefix = `${this.releasePage}/tag/`;
    if (!target.href.startsWith(prefix)) throw new Error('Untrusted GitHub release address.');
    return target.href.slice(prefix.length);
  }
  async check({ githubToken, remember = false } = {}) {
    this.candidate = null;
    const entered = githubToken === undefined ? null : validateGitHubToken(githubToken);
    const token = entered || this.githubToken || await this.savedToken();
    const base = `https://api.github.com/repos/${this.repository}/releases`;
    const readRelease = (url, asset = false) => githubFetch(url, {
      fetcher: this.fetcher, signal: AbortSignal.timeout(20000), token,
      ...(asset ? { accept: 'application/octet-stream' } : {}),
    });
    let release, tag;
    if (token) {
      const response = await readRelease(`${base}/latest`);
      if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
        await response.body?.cancel();
        throw new Error('GitHub is limiting release checks. Try again later or open GitHub Releases.');
      }
      if ([401, 403, 404].includes(response.status)) {
        await response.body?.cancel();
        return { ...this.status(), accessRequired: true, message: response.status === 401
          ? 'GitHub rejected the token. Check that it is valid and has not expired.'
          : 'GitHub could not read a release with this token. Check repository access and Contents read permission.' };
      }
      release = await jsonResponse(response);
      tag = release.tag_name;
      if (release.draft || release.prerelease) throw new Error('The latest release is not a stable application version.');
    } else {
      tag = await this.publicTag();
      if (tag === null) return { ...this.status(), accessRequired: true, message: 'No public release is available. Use a GitHub access token for private releases.' };
      if (tag === '') return { ...this.status(), message: 'No published updates yet.' };
    }
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('The latest release is not a stable application version.');
    if (compareVersions(tag.slice(1), this.current.version) > 0) {
      const name = 'update-manifest.json';
      const manifestUrl = release ? releaseAssetApi(base, release, name) : releaseUrl(this.repository, tag, name);
      const manifest = validateManifest(await jsonResponse(await readRelease(manifestUrl, Boolean(release))), this.repository, tag);
      const asset = manifest.platforms[this.platform];
      if (!asset) throw new Error('This operating system is not supported by the release.');
      this.candidate = { ...manifest, downloadUrl: release ? releaseAssetApi(base, release, asset.name) : asset.url, token };
    }
    if (entered && remember === true && this.accessFile) await this.rememberToken(entered);
    this.githubToken = token;
    return this.candidate ? this.status() : { ...this.status(), message: 'You are up to date.' };
  }
  async requestInstall(jobId) {
    const ready = this.ready;
    if (!this.status().canInstall || !ready || jobId !== ready.jobId) throw new Error('Download and verify the update before installing.');
    if (this.installRequest?.phase === 'installing') throw new Error('An update is already installing.');
    // Keep the original installer guard against copying a database in use.
    const browser = await this.fetcher(`http://localhost:${localSettings.browserPort}/api/app-status`, { signal: AbortSignal.timeout(1000) })
      .then(response => response.ok ? response.json() : null).catch(() => null);
    if (browser?.configId === configurationId) throw new Error('Save your work and stop the standalone browser server, then install from Personal Jira Board or its browser page on localhost:3120.');
    if (ready !== this.ready) throw new Error('Download and verify the update before installing.');
    if (this.installRequest?.phase === 'installing') throw new Error('An update is already installing.');
    this.installRequest = { ...ready, phase: 'waiting', expiresAt: Date.now() + 120000 };
    this.installEvents.emit('waiting');
    return this.status();
  }
  claimInstall(jobId) {
    const request = this.installRequest;
    if (!request || request.jobId !== jobId || request.phase !== 'waiting' || request.expiresAt <= Date.now()) return { claimed: false };
    request.phase = 'installing';
    return { claimed: true };
  }
  failInstall(jobId) {
    if (this.installRequest?.jobId === jobId && this.installRequest.phase === 'installing') this.installRequest.phase = 'failed';
    return this.status();
  }
  async prepare(version) {
    if (this.preparing) throw new Error('An update is already downloading.');
    if (!this.status().canInstall) throw new Error('Open the installed desktop app to install updates.');
    if (!this.candidate || this.candidate.version !== version) throw new Error('Check for updates again before downloading.');
    if (this.installRequest?.phase === 'installing') throw new Error('An update is already installing.');
    this.preparing = true; this.ready = null; this.installRequest = null;
    this.progress = { phase: 'downloading', percent: 0 };
    const id = randomUUID(), directory = path.join(updateRoot, 'jobs', id);
    try {
      const release = this.candidate, asset = release.platforms[this.platform];
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const archive = path.join(directory, 'package.zip');
      await downloadVerified(await githubFetch(release.downloadUrl, {
        fetcher: this.fetcher, token: release.token, accept: 'application/octet-stream',
      }), archive, asset, (bytes) => { this.progress = { phase: 'downloading', percent: Math.floor(bytes / asset.size * 100) }; });
      this.progress = { phase: 'verifying' };
      const packageRoot = this.platform.startsWith('darwin-') ? 'Personal Jira Board.app' : 'PersonalJiraBoard';
      const unpack = path.join(directory, 'unpacked'); await mkdir(unpack);
      await extractUpdateArchive(archive, unpack, packageRoot);
      const incoming = path.join(unpack, packageRoot);
      const resources = process.platform === 'darwin' ? path.join(incoming, 'Contents/Resources') : incoming;
      const info = JSON.parse(await readFile(path.join(resources, 'app/config/build-info.json'), 'utf8'));
      const runtime = JSON.parse(await readFile(path.join(resources, 'Runtime.json'), 'utf8'));
      if (![runtime.appProtocolVersion, runtime.helperProtocolVersion].every(value => Number.isInteger(value) && value > 0)) throw new Error('The release runtime settings are invalid.');
      if (info.version !== release.version || info.commit !== release.commit || info.development) throw new Error('The downloaded application does not match the release.');
      if (process.platform === 'darwin') await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', incoming]);
      // The agent and its Node runtime live outside the application being replaced.
      for (const file of ['update-agent.mjs', 'update-install.mjs']) await cp(path.join(root, 'desktop', file), path.join(directory, file));
      const node = path.join(directory, process.platform === 'win32' ? 'node.exe' : 'node'); await cp(process.execPath, node); await chmod(node, 0o700);
      const backupDirectory = path.join(appSupport, 'backups', `update-${release.version}-${id}`);
      const job = { id, target: process.env.PJB_UPDATE_TARGET, parentPid: Number(process.env.PJB_NATIVE_PID), incoming, version: release.version, appProtocolVersion: runtime.appProtocolVersion, helperProtocolVersion: runtime.helperProtocolVersion, configId: configurationId, boardPort: localSettings.desktopPort, helperPort: localSettings.helperPort, browserPort: localSettings.browserPort, servicePorts: [localSettings.desktopPort, localSettings.helperPort], backupDirectory, backupPaths: { data: taskStorageDirectory('data', storageNamespace), private: taskStorageDirectory('private', storageNamespace), account: accountPath } };
      await writeFile(path.join(directory, 'job.json'), JSON.stringify(job), { mode: 0o600 });
      await rm(archive);
      this.ready = { jobId: id, readyVersion: release.version };
      return { ...this.status(), ...this.ready, progress: null };
    } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
    finally { this.preparing = false; this.progress = null; }
  }
}
