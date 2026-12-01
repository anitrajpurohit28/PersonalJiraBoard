import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { openNodeD1, databasePath } from '../local/node-d1.mjs';
import { runUpdateCommand, extractUpdateArchive } from '../local/update-process.mjs';

test('update commands drain megabytes of output without overflowing buffers and retain bounded failures', async () => {
 await runUpdateCommand(process.execPath, ['-e', "process.stderr.write('x'.repeat(3000000))"]);
 await assert.rejects(runUpdateCommand(process.execPath, ['-e', "process.stderr.write('x'.repeat(3000000)+'REAL EXTRACTION ERROR');process.exitCode=1"]), error => error.message.includes('REAL EXTRACTION ERROR') && error.message.length < 34000);
 await assert.rejects(runUpdateCommand('pjb-nonexistent-command', []), /ENOENT/);
});
test('Windows extraction uses quiet Windows 10-compatible ZIP APIs and literal environment paths', async () => {
 let call;
 await extractUpdateArchive('C:\\My files\\package.zip', 'C:\\My files\\unpack', {platform:'win32',run:async(...args)=>{call=args;}});
 assert.equal(call[0],'powershell.exe');assert.match(call[1].at(-1),/ErrorActionPreference='Stop'/);assert.match(call[1].at(-1),/ExtractToDirectory/);assert.doesNotMatch(call[1].at(-1),/Expand-Archive/);assert.equal(call[2].env.PJB_ARCHIVE,'C:\\My files\\package.zip');
 let mac;await extractUpdateArchive('/package.zip','/unpack',{platform:'darwin',run:async(...args)=>{mac=args;}});assert.equal(mac[0],'/usr/bin/ditto');
});
test('Node SQLite retains D1 query semantics, rolls back failed batches and reopens persistent data', async () => {
 const directory=mkdtempSync(path.join(tmpdir(),'pjb-node-db-'));const file=databasePath(directory);let db=openNodeD1(file);
 try {
  await db.batch([db.prepare('CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL UNIQUE)'),db.prepare('INSERT INTO tasks VALUES (?, ?)').bind(1,'Saved task')]);
  assert.equal((await db.prepare('SELECT * FROM tasks WHERE id=?').bind(1).first()).title,'Saved task');
  assert.equal((await db.prepare('PRAGMA table_info(tasks)').all()).results.length,2);
  await assert.rejects(db.batch([db.prepare('INSERT INTO tasks VALUES (2, ?)').bind('Temporary'),db.prepare('INSERT INTO tasks VALUES (3, ?)').bind('Saved task')]));
  assert.equal(await db.prepare('SELECT * FROM tasks WHERE id=2').first(),null);
  db.close();db=openNodeD1(file);assert.equal((await db.prepare('SELECT * FROM tasks').all()).results.length,1);
 } finally {db.close();rmSync(directory,{recursive:true,force:true});}
});
test('Windows ignores Miniflare bookkeeping and reuses the existing task database', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pjb-db-path-'));
  const legacy = path.join(directory, 'v3/d1/miniflare-D1DatabaseObject');
  const metadata = path.join(legacy, 'metadata.sqlite');
  const file = path.join(legacy, 'existing.sqlite');
  try {
    mkdirSync(legacy, { recursive: true });
    const bookkeeping = new DatabaseSync(metadata);
    try { bookkeeping.exec('CREATE TABLE _cf_ALARM (id INTEGER PRIMARY KEY)'); }
    finally { bookkeeping.close(); }
    const original = readFileSync(metadata);
    const native = path.join(directory, 'native', 'tasks.sqlite');
    assert.equal(databasePath(directory), native);

    const saved = openNodeD1(file);
    try { await saved.prepare("CREATE TABLE tasks AS SELECT 'Saved task' AS title").run(); }
    finally { saved.close(); }
    assert.equal(databasePath(directory), file);
    const reopened = openNodeD1(databasePath(directory));
    try { assert.equal((await reopened.prepare('SELECT title FROM tasks').first()).title, 'Saved task'); }
    finally { reopened.close(); }
    assert.deepEqual(readFileSync(metadata), original);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Windows still refuses to choose between multiple task databases', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pjb-db-conflict-'));
  const legacy = path.join(directory, 'v3/d1/miniflare-D1DatabaseObject');
  const native = path.join(directory, 'native', 'tasks.sqlite');
  try {
    mkdirSync(legacy, { recursive: true });
    mkdirSync(path.dirname(native));
    writeFileSync(path.join(legacy, 'first.sqlite'), '');
    writeFileSync(path.join(legacy, 'second.sqlite'), '');
    assert.throws(() => databasePath(directory), /Multiple local task databases/);

    rmSync(path.join(legacy, 'second.sqlite'));
    writeFileSync(native, '');
    assert.throws(() => databasePath(directory), (error) => {
      assert.equal(error.message.split('\n')[1], path.resolve(directory));
      assert.match(error.message, /back up the entire folder/);
      return true;
    });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('two local board processes can write the existing task database without losing either change', { timeout: 10000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pjb-shared-db-'));
  const legacy = path.join(directory, 'v3/d1/miniflare-D1DatabaseObject', 'existing.sqlite');
  let second;
  let child;
  let exit;
  try {
    const first = openNodeD1(legacy);
    try {
      await first.prepare("CREATE TABLE tasks AS SELECT 'Existing local task' AS title").run();
    } finally { first.close(); }

    child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN IMMEDIATE; INSERT INTO tasks VALUES ('Browser task')");
      console.log('locked');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 350);
    `, legacy], { stdio: ['ignore', 'pipe', 'inherit'] });
    exit = once(child, 'exit');
    await Promise.race([
      once(child.stdout, 'data'),
      exit.then(() => { throw new Error('The first board exited before it acquired the write lock.'); }),
    ]);

    second = openNodeD1(databasePath(directory));
    await second.batch([second.prepare("INSERT INTO tasks VALUES ('Desktop task')")]);
    assert.equal((await exit)[0], 0);
    const result = await second.prepare("SELECT title FROM tasks ORDER BY rowid").all();
    assert.deepEqual(result.results.map(row => row.title), ['Existing local task', 'Browser task', 'Desktop task']);
  } finally {
    second?.close();
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    if (exit) await exit.catch(() => {});
    rmSync(directory, { recursive: true, force: true });
  }
});
