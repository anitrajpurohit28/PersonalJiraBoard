import test from 'node:test';
import assert from 'node:assert/strict';
import {pendingAreaCounts,countTasksByLevel,taskCountLabel} from '../lib/board-summary.ts';
import {completionDay,completionGoals,completedTaskMonths,completionCsv,completionRows,datedCompletions,financialYearReports,monthlyTotalsCsv} from '../lib/completion-report.ts';
const task=(id,completedAt,extra={})=>({id,jiraKey:`KAN-${id}`,title:`Task ${id}`,source:'jira',completedAt,archived:true,...extra});
const group=(id,date,extra={})=>({key:`KAN-${id}`,parent:task(id,date),children:[],matches:[task(id,date)],...extra});
function zone(name,run){const before=process.env.TZ;process.env.TZ=name;try{run();}finally{if(before===undefined)delete process.env.TZ;else process.env.TZ=before;}}

test('Area badges count every unfinished task and subtask, including Unassigned, without filters or completion history',()=>{
 const tasks=[{areaId:'work',archived:false},{areaId:'work',archived:false,parentKey:'KAN-1'},{areaId:'work',archived:true,isSubtask:true},{areaId:'learn',archived:false},{areaId:null,archived:false},{areaId:'',archived:false,isSubtask:true},{areaId:'personal',archived:true}];
 const original=structuredClone(tasks), counts=pendingAreaCounts(tasks);
 assert.deepEqual([...counts],[['work',{main:1,subtasks:1}],['learn',{main:1,subtasks:0}],['',{main:1,subtasks:1}]]);
 assert.deepEqual(tasks,original);
 assert.equal(taskCountLabel(counts.get('personal')),'(0-0)');
 assert.equal(taskCountLabel(countTasksByLevel(tasks.filter(row=>row.archived))),'(1-1)');
});

test('local midnight starts a new completion month, including year boundaries',()=>zone('Asia/Kolkata',()=>{
 const groups=[group(1,'2025-12-31T18:29:59Z'),group(2,'2025-12-31T18:30:00Z'),group(3,'2026-02-01T09:00:00Z')];
 const months=completedTaskMonths(groups);
 assert.deepEqual(months.map(month=>month.key),['2026-02','2026-01','2025-12']);
 assert.equal(months[0].label,'February 2026');
 assert.deepEqual(months.map(month=>month.groups[0].parent.id),[3,2,1]);
}));

test('completion dates use the local UTC offset, except calendar dates stay on their stated day',()=>zone('America/New_York',()=>{
 assert.equal(completionDay('2026-11-01 03:59:59.750'),'2026-10-31');
 assert.equal(completionDay('2026-11-01T04:00:00Z'),'2026-11-01');
 assert.equal(completionDay('2026-11-01T06:30:00Z'),'2026-11-01');
 assert.equal(completionDay('2026-04-01'),'2026-04-01');
 assert.equal(completionDay('2026-02-30'),null);
}));

test('monthly grouping keeps subtasks with their parent and preserves the chosen order within a month',()=>zone('Asia/Kolkata',()=>{
 const rows=[group(1,'2026-11-26T09:00:00Z',{children:[task(2,'2026-10-13T08:00:00Z')]}),group(3,'2026-11-27T10:00:00Z'),group(4,'2026-10-18T10:00:00Z')];
 const before=structuredClone(rows),months=completedTaskMonths(rows);
 assert.deepEqual(months[0].groups.map(group=>group.parent.id),[1,3]);
 assert.equal(months[0].groups[0].children[0].id,2);
 assert.deepEqual(rows,before);
}));

test('undated completions have an explicit last section instead of using an unrelated modification date',()=>zone('Asia/Kolkata',()=>{
 const rows=[group(1,null,{parent:task(1,null,{updatedAt:'2026-10-28T00:00:00Z'})}),group(2,'invalid'),group(3,'2026-10-26 01:00:00')];
 const months=completedTaskMonths(rows);
 assert.equal(months[0].key,'2026-10');
 assert.equal(months[1].label,'Completion date unavailable');
 assert.deepEqual(months[1].groups.map(group=>group.parent.id),[1,2]);
 assert.deepEqual(completedTaskMonths([]),[]);
}));

test('orphaned completed siblings are placed in their own months without losing or duplicating matches',()=>zone('Asia/Kolkata',()=>{
 const children=[task(1,'2026-11-26T09:00:00Z'),task(2,'2026-10-19T09:00:00Z'),task(3,null,{archived:false})];
 const rows=[{key:'parent:KAN-99',parent:null,children,matches:children.slice(0,2)}];
 const months=completedTaskMonths(rows);
 assert.deepEqual(months.map(month=>month.key),['2026-11','2026-10']);
 assert.deepEqual(months.flatMap(month=>month.groups.flatMap(group=>group.matches.map(task=>task.id))),[1,2]);
 assert.ok(months.every(month=>month.groups[0].children.length===1));
}));

test('financial-year charts count one area from local April through March and compare equivalent periods', () => zone('Asia/Kolkata', () => {
  const { dated, undated } = datedCompletions([
    task(1, '2024-04-01', { areaId: 'work' }),
    task(2, '2025-12-17', { areaId: 'work' }),
    task(3, '2026-03-31T18:29:59Z', { areaId: 'work' }),
    task(4, '2026-03-31T18:30:00Z', { areaId: 'work' }),
    task(5, '2026-12-10', { parentKey: 'KAN-99', areaId: 'work' }),
    task(6, '2026-12-17', { areaId: 'work' }),
    task(7, '2026-12-17', { areaId: 'work', archived: false }),
    task(8, null, { areaId: 'work' }),
    task(9, '2026-12-10', { areaId: 'personal' }),
    task(10, null, { areaId: 'personal' }),
    task(11, '2023-04-01', { areaId: null }),
  ], 'work');
  assert.equal(undated, 1);
  const reports = financialYearReports(dated, '2026-12-17');
  assert.deepEqual(reports.map(({ year, total }) => [year, total]), [[2026, 3], [2025, 2], [2024, 1]]);
  assert.deepEqual(reports[0].months.map(({ label }) => label), ['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar']);
  assert.equal(reports[0].months[0].count, 1);
  assert.equal(reports[0].months[8].count, 2);
  assert.equal(reports[0].months[11].count, 0);
  assert.equal(reports[1].months[11].count, 1);
  assert.deepEqual(reports[0].comparison, { difference: 2, previousTotal: 1 });
  assert.deepEqual(reports[1].comparison, { difference: 1, previousTotal: 1 });
  const csv = monthlyTotalsCsv(reports, 'Work');
  assert.ok(csv.startsWith('\uFEFF"Area","Financial year","Month","Completed"\r\n'));
  assert.match(csv, /"Work","FY 2026","Apr 2026","1"\r\n/);
  assert.match(csv, /"Work","FY 2026","Mar 2027","0"\r\n/);
}));

test('date-range reports include both endpoints and serialize the exact results to CSV', () => zone('UTC', () => {
  const tasks = [
    task(1, '2026-04-01', { areaId: 'work', title: 'Draft "Q1", review' }),
    task(2, '2026-04-02', { areaId: 'work', parentKey: 'KAN-1', title: '=1+1' }),
    task(3, '2026-04-03', { areaId: 'work' }),
    task(4, '2026-03-31', { areaId: 'work' }),
    task(5, '2026-04-02', { areaId: null }),
    task(6, '2026-04-02', { areaId: 'personal' }),
  ];
  const { dated } = datedCompletions(tasks, 'work');
  assert.deepEqual(datedCompletions(tasks, '').dated.map(({ task }) => task.id), [5]);
  const areas = new Map([['work', 'Work']]);
  const rows = completionRows(dated, '2026-04-01', '2026-04-02', areas);
  assert.deepEqual(rows.map(({ id, area, type }) => [id, area, type]), [[2, 'Work', 'Subtask'], [1, 'Work', 'Main task']]);
  assert.deepEqual(completionRows(dated, '2026-04-01', '2026-04-01', areas).map(({ id }) => id), [1]);
  assert.equal(completionCsv(rows),
    '\uFEFF"Completed","Task","Area","Type","Jira key"\r\n' +
    '"2026-04-02","\'=1+1","Work","Subtask","KAN-2"\r\n' +
    '"2026-04-01","Draft ""Q1"", review","Work","Main task","KAN-1"\r\n');
}));


test('completion goals reset each Monday and today excludes future completion dates', () => {
  const rows = ['2025-12-28', '2025-12-29', '2026-01-01', '2026-01-02', '2026-01-05'].map((day) => ({ day }));
  assert.deepEqual(completionGoals(rows, '2026-01-01'), { daily: 1, weekly: 2 });
  assert.deepEqual(completionGoals(rows, '2026-01-05'), { daily: 1, weekly: 1 });
});
