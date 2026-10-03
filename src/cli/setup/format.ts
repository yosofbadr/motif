import type { Colors } from '../format.js';
import type { Change, SetupPlan } from './index.js';

const PART = { server: 'MCP server', skill: 'Skill     ' };
const PLAN = { add: 'add', update: 'replace', remove: 'remove', none: 'no change', kept: 'left as it is' };
const DONE = { ...PLAN, add: 'added', update: 'replaced', remove: 'removed' };

/** Before a run: every command and file change. After it: what became of each part. */
export function formatSetup(plan: SetupPlan, c: Colors, stage: 'plan' | 'done'): string {
  const words = stage === 'plan' ? PLAN : DONE;
  const line = (change: Change) => {
    const word = change.action === 'kept' ? c.yellow(words.kept) : change.action === 'none' ? c.dim(words.none) : c.green(words[change.action]);
    return `  ${PART[change.part]}  ${word}${change.note ? c.dim(`  ${change.note}`) : ''}`;
  };
  const lines = [`${c.bold(plan.label)}${plan.dryRun ? c.dim('  dry run, nothing changed') : ''}`];
  for (const change of plan.changes) {
    lines.push(line(change));
    if (stage === 'plan') for (const step of change.steps) lines.push(`    ${step}`);
  }
  const changed = plan.changes.some((change) => change.steps.length);
  if (stage === 'done' && changed) lines.push('', `Restart ${plan.label} to ${plan.undo ? 'finish' : 'use it'}.${plan.undo ? '' : ` To take this back: motif setup ${plan.client} --undo`}`);
  return lines.join('\n');
}
