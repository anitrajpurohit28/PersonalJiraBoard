import { readFile, writeFile, mkdir, rename, open } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { storageNamespace } from "../config/settings.mjs";
import { jiraError } from "../lib/jira-fields.mjs";

import { taskStorageDirectory } from "./storage-paths.mjs";

export const privateDirectory = taskStorageDirectory("private", storageNamespace);
const suppliedFile = fileURLToPath(new URL("../config/credentials.json", import.meta.url));

export function validateApiToken(value) {
  if (typeof value !== "string" || !value.trim() || /[\s\r\n]/.test(value.trim()) || value.length > 10000) throw jiraError("Enter a valid Jira API token.");
  return value.trim();
}
export function parseCredentialToken(text, file = "the private credentials file") {
  let parsed;
  // Windows PowerShell 5.1 can write UTF-8 JSON with a leading BOM.
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw jiraError(`Jira credentials in ${file} must contain valid JSON. Use the format in config/credentials.example.json.`); }
  if (!parsed?.apiToken) return null;
  return validateApiToken(parsed.apiToken);
}
async function readToken(file) {
  let text;
  try { text = await readFile(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  return parseCredentialToken(text, file);
}
export async function loadApiToken(directory = privateDirectory) {
  if (process.env.JIRA_API_TOKEN) return { token: validateApiToken(process.env.JIRA_API_TOKEN), source: "environment" };
  const supplied = await readToken(suppliedFile);
  if (supplied) return { token: supplied, source: "config/credentials.json" };
  const saved = await readToken(path.join(directory, "credentials.json"));
  return saved ? { token: saved, source: "saved on this device" } : null;
}
export async function saveApiToken(token, directory = privateDirectory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const savedFile = path.join(directory, "credentials.json");
  const temporary = `${savedFile}.tmp`;
  await writeFile(temporary, JSON.stringify({ apiToken: validateApiToken(token) }, null, 2), { mode: 0o600 });
  await rename(temporary, savedFile);
}

export async function readCreateReceipt(requestId) {
  try { return JSON.parse(await readFile(path.join(privateDirectory, `create-${requestId}.json`), "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
export async function writeCreateReceipt(requestId, value) {
  await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
  const destination = path.join(privateDirectory, `create-${requestId}.json`);
  const temporary = `${destination}.tmp`;
  const handle = await open(temporary, "w", 0o600);
  try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
  await rename(temporary, destination);
}
