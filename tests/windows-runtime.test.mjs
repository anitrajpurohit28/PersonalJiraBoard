import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { migrateWindowsStorage } from '../local/storage-paths.mjs';
import { openNodeD1, databasePath } from '../local/node-d1.mjs';
import { runUpdateCommand, extractUpdateArchive } from '../local/update-process.mjs';

test('update commands drain megabytes of output without overflowing buffers and retain bounded failures', async () => {
 await runUpdateCommand(process.execPath, ['-e', "process.stderr.write('x'.repeat(3000000))"]);
 await assert.rejects(runUpdateCommand(process.execPath, ['-e', "process.stderr.write('x'.repeat(3000000)+'REAL EXTRACTION ERROR');process.exitCode=1"]), error => error.message.includes('REAL EXTRACTION ERROR') && error.message.length < 34000);
 await assert.rejects(runUpdateCommand('pjb-nonexistent-command', []), /ENOENT/);
});
test('Windows updates extract deeply nested files and preserve their contents', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pjb update path '));
  try {
    const root = 'PersonalJiraBoard';
    const archive = path.join(directory, 'package.zip');
    const destination = path.join(directory, 'unpacked');
    const entry = [
      root, 'app', 'node_modules', 'next', 'dist', 'compiled',
      'react-server-dom-turbopack-experimental', 'cjs', 'extra-nesting'.repeat(8),
      'react-server-dom-turbopack-client.browser.development.js',
    ].join('/');
    const outputFile = path.join(destination, entry);
    assert.ok(outputFile.length > 260);
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', [
      'import sys, zipfile',
      'archive, nested, root = sys.argv[1:]',
      'with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:',
      '    z.writestr(nested, "nested payload")',
      '    z.writestr(root + "/empty.txt", "", zipfile.ZIP_STORED)',
      '    z.writestr(root + "/café.txt", "stored payload", zipfile.ZIP_STORED)',
      '    z.writestr(root + "/empty-folder/", "")',
    ].join('\n'), archive, entry, root]);
    await extractUpdateArchive(archive, destination, root, { platform: 'win32' });
    assert.equal(readFileSync(outputFile, 'utf8'), 'nested payload');
    assert.equal(readFileSync(path.join(destination, root, 'empty.txt'), 'utf8'), '');
    assert.equal(readFileSync(path.join(destination, root, 'café.txt'), 'utf8'), 'stored payload');
    assert.ok(existsSync(path.join(destination, root, 'empty-folder')));

    let mac;
    await extractUpdateArchive(archive, destination, root, { platform: 'darwin', run: async (...args) => { mac = args; } });
    assert.deepEqual(mac, ['/usr/bin/ditto', ['-x', '-k', archive, destination]]);

    const broken = readFileSync(archive);
    const centralOffset = broken.readUInt32LE(broken.length - 6);
    broken.writeUInt32LE(1, centralOffset + 24);
    writeFileSync(archive, broken);
    await assert.rejects(extractUpdateArchive(archive, path.join(directory, 'broken'), root, { platform: 'win32' }), /declared size/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows extraction rejects device names and path aliases before writing files', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pjb bad update '));
  try {
    const root = 'PersonalJiraBoard';
    const archive = path.join(directory, 'package.zip');
    const destination = path.join(directory, 'unpacked');
    for (const entry of ['NUL.txt', 'folder /file.txt', 'file.txt:stream', '../outside.txt']) {
      execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', [
        'import sys, zipfile',
        'with zipfile.ZipFile(sys.argv[1], "w") as z:',
        '    z.writestr("PersonalJiraBoard/regular.txt", "keep")',
        '    z.writestr("PersonalJiraBoard/" + sys.argv[2], "unsafe")',
      ].join('\n'), archive, entry]);
      await assert.rejects(extractUpdateArchive(archive, destination, root, { platform: 'win32' }), /Unsafe/);
      assert.equal(existsSync(destination), false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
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
test("Windows migrates all account databases, sidecars, and private data into one folder", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pjb-storage-"));
  const previous = path.join(root, "PersonalTaskBoard");
  const current = path.join(root, "PersonalJiraBoard");
  const files = {
    "data/personal-one/native/tasks.sqlite": "task database",
    "data/personal-one/native/tasks.sqlite-wal": "pending writes",
    "data/personal-one/native/tasks.sqlite-shm": "shared memory",
    "data/personal-two/v3/d1/legacy.sqlite": "older database",
    "private/personal-one/credentials.json": "saved token",
    "private/personal-one/workspace-v1.json": "offline queue",
    "private/personal-two/attachments/file": "attachment",
  };
  try {
    mkdirSync(path.join(current, "data/personal-three"), { recursive: true });
    writeFileSync(path.join(current, "account.json"), "account settings");
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(previous, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const options = { root, platform: "win32", overrides: {} };
    migrateWindowsStorage("personal-one", options);
    migrateWindowsStorage("personal-one", options);
    assert.equal(existsSync(previous), false);
    assert.equal(readFileSync(path.join(current, "account.json"), "utf8"), "account settings");
    assert.ok(existsSync(path.join(current, "data/personal-three")));
    for (const [file, content] of Object.entries(files)) assert.equal(readFileSync(path.join(current, file), "utf8"), content);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Windows keeps both copies if the selected account is already present in both roots", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pjb-storage-conflict-"));
  const previous = path.join(root, "PersonalTaskBoard/data/personal-one");
  const current = path.join(root, "PersonalJiraBoard/data/personal-one");
  try {
    for (const [directory, content] of [[previous, "legacy"], [current, "current"]]) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, "tasks.sqlite"), content);
    }
    assert.throws(() => migrateWindowsStorage("personal-one", { root, platform: "win32", overrides: {} }), /Both Windows storage folders/);
    assert.equal(readFileSync(path.join(previous, "tasks.sqlite"), "utf8"), "legacy");
    assert.equal(readFileSync(path.join(current, "tasks.sqlite"), "utf8"), "current");
  } finally { rmSync(root, { recursive: true, force: true }); }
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
