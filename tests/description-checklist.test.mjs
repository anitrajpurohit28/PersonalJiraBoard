import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDescriptionDocument, toggleDescriptionCheck, writeDescriptionDocument } from '../lib/description-document.mjs';
import { toAdf, adfText, personalFields, comparableField } from '../lib/jira-fields.mjs';
import { jiraFixture } from './jira-fixture.mjs';

test('the description keeps normal text, ignores empty checklist markers and preserves duplicate items', () => {
  const prose = 'First line\n\nhttps://example.com\nLast line';
  assert.equal(writeDescriptionDocument(parseDescriptionDocument(prose)), prose);
  const blocks = parseDescriptionDocument('Heading\n- [ ] Same\n- [X] Same\n- [ ]');
  assert.deepEqual(blocks.map(({ type, text, done }) => [type, text, done]), [
    ['text', 'Heading', undefined],
    ['check', 'Same', false],
    ['check', 'Same', true],
  ]);
});

test('completed checklist items sink stably and reopening them restores them to unfinished work', () => {
  const original = '- [ ] First\n- [ ] Second\n- [x] Third';
  const blocks = parseDescriptionDocument(original);
  const checked = toggleDescriptionCheck(blocks, blocks[0].id, true);
  assert.equal(writeDescriptionDocument(checked), '- [ ] Second\n- [x] First\n- [x] Third');
  assert.equal(writeDescriptionDocument(toggleDescriptionCheck(checked, blocks[2].id, false)), '- [ ] Second\n- [ ] Third\n- [x] First');
  assert.equal(writeDescriptionDocument(blocks), original);
});

test('Jira description round-trips check states, links and checked-item strikethrough with supported paragraph nodes',()=>{
 const value='- [ ] Read www.example.com\n- [x] Finished https://example.org';
 const doc=toAdf(value,{checklist:true});
 assert.equal(adfText(doc).trimEnd(),value);assert.ok(doc.content.every(node=>node.type==='paragraph'));
 assert.ok(doc.content[0].content.every(node=>!(node.marks||[]).some(mark=>mark.type==='strike')));
 assert.ok(doc.content[1].content.every(node=>node.marks.some(mark=>mark.type==='strike')));
 assert.ok(doc.content[1].content.some(node=>node.marks.some(mark=>mark.type==='link')));
 assert.equal(comparableField('description',doc),comparableField('description',value));
 assert.ok(toAdf(value).content.every(node=>node.content.every(inline=>!(inline.marks||[]).some(mark=>mark.type==='strike'))),'Comments keep normal plain-text behavior');
});
test('offline description checklist survives restart, syncs to Jira and imports subsequent Jira edits',async()=>{
 const fixture=jiraFixture(), client=await fixture.makeClient().initialise(), workspace=fixture.makeWorkspace();
 await workspace.prime(client);await workspace.synchronize(client);
 const description='- [ ] Draft\n- [x] Research';
 await workspace.update('KAN-1',{fields:{description}});
 assert.equal(adfText(workspace.viewIssue('KAN-1').fields.description).trimEnd(),description);
 const restarted=fixture.makeWorkspace();await restarted.load();assert.equal(adfText(restarted.viewIssue('KAN-1').fields.description).trimEnd(),description);
 await restarted.synchronize(client);assert.equal(restarted.queueSummary().pending,0);
 const saved=fixture.issues.get('KAN-1').fields.description;
 assert.equal(adfText(saved).trimEnd(),description);assert.deepEqual(parseDescriptionDocument(adfText(saved)).filter(block=>block.type==='check').map(block=>block.done),[false,true]);
 const changed='- [x] Draft\n- [x] Research';fixture.issues.get('KAN-1').fields.description=toAdf(changed,{checklist:true});
 fixture.issues.get('KAN-1').fields.updated='2026-12-01T00:00:00Z';await restarted.synchronize(client);
 assert.equal(adfText(restarted.viewIssue('KAN-1').fields.description).trimEnd(),changed);
});
test('description checklist keeps the existing Jira field-size validation',()=>{
 const field={fieldId:'description',name:'Description',required:false,schema:{type:'string'},allowedValues:[]};
 assert.throws(()=>personalFields([field],{description:'- [ ] '+ 'x'.repeat(32000)},'me'),/32,000/);
});
