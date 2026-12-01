export type GoalFilterKey = 'goals' | 'states' | 'stages' | 'owners' | 'priorities';
export type GoalFilters = Record<GoalFilterKey, string[]>;
export function normalizeStageFilter(value: string): string { return ['Inbox', 'Assign', '-'].includes(value) ? 'Unstaged' : value; }
export const emptyGoalFilters = (): GoalFilters => ({ goals: [], states: [], stages: [], owners: [], priorities: [] });
export type FilterableTask = { goal: string; state: string; stage: string; owner: string; priority: string; decision: boolean; ready: boolean; active: boolean };
export function matchesGoalFilters(row: FilterableTask, filters: GoalFilters, quick: string[]): boolean {
  return (!filters.goals.length || filters.goals.includes(row.goal)) &&
    (!filters.states.length || filters.states.includes(row.state)) &&
    (!filters.stages.length || filters.stages.includes(row.stage || '-') || (filters.stages.includes('Unstaged') && !['Stage', 'Run', 'Review', 'Done'].includes(row.stage))) &&
    (!filters.owners.length || filters.owners.includes(row.owner || '-')) &&
    (!filters.priorities.length || filters.priorities.includes(row.priority || 'normal')) &&
    (!quick.length || (quick.includes('decisions') && row.decision) ||
      (quick.includes('ready') && row.ready) || (quick.includes('active') && row.active));
}
