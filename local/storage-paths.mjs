import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const supportRoot = process.platform === "darwin" ? path.join(homedir(), "Library/Application Support")
  : process.platform === "win32" ? process.env.LOCALAPPDATA || path.join(homedir(), "AppData/Local")
  : process.env.XDG_DATA_HOME || path.join(homedir(), ".local/share");
export const appSupport = path.join(supportRoot, "PersonalJiraBoard");
const legacyRoot = path.join(supportRoot, "PersonalTaskBoard");
const privateRoot = !["win32", "darwin"].includes(process.platform) ? path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "PersonalTaskBoard") : legacyRoot;
const override = { data: process.env.PERSONAL_TASK_BOARD_DATA_DIR, private: process.env.PERSONAL_TASK_BOARD_PRIVATE_DIR || undefined };
const storageKinds = ["data", "private"];

export function taskStorageDirectory(kind, namespace) {
  const root = process.platform === "win32" ? appSupport : kind === "private" ? privateRoot : legacyRoot;
  return override[kind] ?? path.join(root, kind, namespace);
}

export function packagingPrivateDirectory(namespace) {
  const target = taskStorageDirectory("private", namespace);
  const previous = path.join(legacyRoot, "private", namespace);
  // A preconfigured build can save a token before the old app has quit.
  return process.platform === "win32" && !override.private && !existsSync(target) && existsSync(previous) ? previous : target;
}

function removeEmpty(directory) {
  try { rmdirSync(directory); }
  catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
}

export function migrateWindowsStorage(namespace, {
  platform = process.platform, root = supportRoot, overrides = override,
} = {}) {
  if (platform !== "win32") return;
  const previous = path.join(root, "PersonalTaskBoard");
  const current = path.join(root, "PersonalJiraBoard");
  const kinds = storageKinds.filter((kind) => !overrides[kind]);
  const reportConflict = (from, to) => {
    throw new Error(`Both Windows storage folders contain this account. Keep both copies and resolve the conflict before starting.\n${from}\n${to}`);
  };
  for (const kind of kinds) {
    const from = path.join(previous, kind, namespace), to = path.join(current, kind, namespace);
    // Check the source last because the board and helper can start together.
    if (existsSync(to) && existsSync(from)) reportConflict(from, to);
  }
  for (const kind of kinds) {
    const source = path.join(previous, kind), destination = path.join(current, kind);
    let entries;
    try { entries = readdirSync(source); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (entries.length) mkdirSync(destination, { recursive: true });
    for (const entry of entries) {
      const from = path.join(source, entry), to = path.join(destination, entry);
      if (!existsSync(to)) {
        try { renameSync(from, to); }
        catch (error) {
          if (!existsSync(to)) throw new Error(`Could not move Windows storage. Close older Personal Jira Board instances and retry.\n${from}`, { cause: error });
          // The other startup process may have just moved the same directory.
        }
      }
      if (entry === namespace && existsSync(from)) reportConflict(from, to);
    }
    removeEmpty(source);
  }
  removeEmpty(previous);
}
