import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyGoalFilters, matchesGoalFilters, normalizeStageFilter } from './src/lib/goal-filters.ts';
const task = {goal:'G2',state:'doing',stage:'Run',owner:'a2',priority:'high',decision:true,ready:false,active:true};
test('OR within fields and AND across fields', () => {
  const f = {...emptyGoalFilters(), goals:['G1','G2'], states:['todo','doing'], owners:['a2']};
  assert.equal(matchesGoalFilters(task,f,[]),true);
  assert.equal(matchesGoalFilters(task,{...f,owners:['a1']},[]),false);
  assert.equal(matchesGoalFilters(task,f,['decisions','active']),true);
  assert.equal(matchesGoalFilters(task,f,['decisions','ready']),true);
  assert.equal(matchesGoalFilters(task,f,['ready']),false);
  assert.equal(matchesGoalFilters(task,{...f,owners:['a1']},['decisions','ready']),false);
});
test('empty owner and stage use the unassigned choice', () => {
  assert.equal(matchesGoalFilters({...task, owner:'',stage:''},{...emptyGoalFilters(),owners:['-'],stages:['-']},[]),true);
});

test('Unstaged matches Inbox, Assign and missing stage, but not Run', () => {
  const f = {...emptyGoalFilters(), stages:['Unstaged']};
  for (const stage of ['Inbox', 'Assign', '']) assert.equal(matchesGoalFilters({...task, stage},f,[]),true);
  for (const stage of ['Run']) assert.equal(matchesGoalFilters({...task, stage},f,[]),false);
});

test('legacy stage filter values normalize to Unstaged', () => {
  for (const value of ['-', 'Inbox', 'Assign']) assert.equal(normalizeStageFilter(value), 'Unstaged');
  assert.equal(normalizeStageFilter('Run'), 'Run');
});
