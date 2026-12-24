import test from 'node:test';
import assert from 'node:assert/strict';
import { JiraConnection } from '../local/jira-connection.mjs';
import { jiraFixture } from './jira-fixture.mjs';

test('failed reconnect keeps cached tasks and exposes a useful connection error without credentials', async () => {
 const fixture=jiraFixture();const broker=new JiraConnection({workspace:fixture.makeWorkspace(),autoSync:false,loadToken:async()=>null,createClient:fixture.makeClient});
 await broker.connect({apiToken:'fixture-secret'});fixture.state.offline=true;
 const status=await broker.connect({apiToken:'fixture-secret'});
 assert.equal(status.connected,false);assert.equal(status.availableOffline,true);assert.ok(status.connectionError);assert.equal(JSON.stringify(status).includes('fixture-secret'),false);
 fixture.state.offline=false;await broker.connect();assert.equal(broker.publicStatus().connected,true);assert.equal(broker.publicStatus().connectionError,null);
});
test('session-only token survives automatic reconnect but is forgotten on explicit disconnect', async()=>{
 const fixture=jiraFixture(),tokens=[];const broker=new JiraConnection({workspace:fixture.makeWorkspace(),autoSync:false,loadToken:async()=>null,saveToken:()=>assert.fail('session token saved to disk'),createClient:token=>{tokens.push(token);return fixture.makeClient(token);}});
 await broker.connect({apiToken:'session-fixture',remember:false});fixture.state.offline=true;await broker.tick();fixture.state.offline=false;await broker.tick();
 assert.equal(broker.publicStatus().connected,true);assert.deepEqual(tokens,['session-fixture','session-fixture']);
 broker.disconnect();assert.equal(broker.publicStatus().hasCredential,false);await broker.connect();assert.equal(broker.publicStatus().connected,false);
});
test('a pasted replacement token is used after an in-flight startup attempt finishes',async()=>{
 const fixture=jiraFixture(),tokens=[];let unblock;const blocked=new Promise(resolve=>{unblock=resolve;});
 const broker=new JiraConnection({workspace:fixture.makeWorkspace(),autoSync:false,loadToken:async()=>({token:'old-fixture',source:'saved'}),createClient:token=>{tokens.push(token);const client=fixture.makeClient(token);if(token==='old-fixture')client.initialise=async()=>{await blocked;throw Object.assign(Error('Old token rejected'),{status:401});};return client;}});
 const first=broker.connect();await new Promise(resolve=>setImmediate(resolve));const replacement=broker.connect({apiToken:'new-fixture'});unblock();await assert.rejects(first,/Old token/);await replacement;
 assert.deepEqual(tokens,['old-fixture','new-fixture']);assert.equal(broker.publicStatus().connected,true);
});

test("pausing and leaving Local Mode reuse an unsaved session token without writing it to disk", async () => {
  const fixture = jiraFixture();
  const tokens = [];
  const broker = new JiraConnection({
    workspace: fixture.makeWorkspace(), autoSync: false, loadToken: async () => null,
    saveToken: () => assert.fail("A session-only token must stay in memory"),
    createClient: (token) => { tokens.push(token); return fixture.makeClient(token); },
  });

  await broker.connect({ apiToken: "session-fixture", remember: false });
  await broker.tick();
  const first = fixture.calls.length;
  assert.equal(broker.pause().hasCredential, true);
  await broker.tick();
  await broker.changeLocalMode({ action: "enable" });
  await broker.command("update", { key: "KAN-1", fields: { summary: "Queued in Local Mode" } });
  await broker.changeLocalMode({ action: "leave", sync: false });
  assert.equal((await broker.status()).syncMode, "held");
  assert.equal(fixture.calls.length, first);

  await broker.changeLocalMode({ action: "resume", sync: true });
  const approved = await broker.status();
  assert.equal(approved.hasCredential, true);
  assert.equal(approved.credentialSource, "entered for this session");
  assert.equal(JSON.stringify(approved).includes("session-fixture"), false);
  const synced = await broker.command("issues", { refresh: true });
  assert.equal(synced.connected, true);
  assert.equal(synced.queue.pending, 0);
  assert.equal(fixture.issues.get("KAN-1").fields.summary, "Queued in Local Mode");
  assert.deepEqual(tokens, ["session-fixture", "session-fixture"]);
});

test("a remembered token reconnects after restarting in Local Mode with no requests until approval", async () => {
  const fixture = jiraFixture();
  let remembered;
  const options = {
    autoSync: false,
    loadToken: async () => remembered && ({ token: remembered, source: "saved on this device" }),
    saveToken: async (token) => { remembered = token; },
    createClient: (token) => { assert.equal(token, "saved-fixture"); return fixture.makeClient(token); },
  };

  const first = new JiraConnection({ ...options, workspace: fixture.makeWorkspace() });
  await first.connect({ apiToken: "saved-fixture", remember: true });
  await first.tick();
  await first.changeLocalMode({ action: "enable" });
  await first.command("update", { key: "KAN-1", fields: { summary: "Saved before restart" } });
  const beforeResume = fixture.calls.length;
  const restarted = new JiraConnection({ ...options, workspace: fixture.makeWorkspace() });
  assert.equal((await restarted.status()).syncMode, "local");
  assert.equal(fixture.calls.length, beforeResume);
  await restarted.changeLocalMode({ action: "leave", sync: true });
  const synced = await restarted.command("issues", { refresh: true });
  assert.equal(synced.hasCredential, true);
  assert.equal(synced.credentialSource, "saved on this device");
  assert.equal(synced.connected, true);
  assert.equal(fixture.issues.get("KAN-1").fields.summary, "Saved before restart");
});
