import { spawn } from 'node:child_process';
import { extractWindowsUpdateArchive, validateArchive } from './update-archive.mjs';

// Drain both pipes continuously; verbose extractors must not exhaust execFile's maxBuffer.
export function runUpdateCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = Buffer.alloc(0);
    const collect = chunk => { tail = Buffer.concat([tail, chunk]).subarray(-32768); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Update command ${command} failed (${signal || code}). ${tail.toString('utf8').trim()}`));
    });
  });
}
export async function extractUpdateArchive(archive, destination, root, { platform = process.platform, run = runUpdateCommand } = {}) {
  if (platform === 'win32') return extractWindowsUpdateArchive(archive, destination, root);
  if (platform !== 'darwin') throw new Error('Desktop updates require macOS or Windows.');
  await validateArchive(archive, root);
  return run('/usr/bin/ditto', ['-x', '-k', archive, destination]);
}
