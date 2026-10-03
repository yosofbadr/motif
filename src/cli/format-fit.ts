import type { Fit } from '../core/fit/index.js';
import type { Colors } from './format.js';

const VERDICT = { fits: 'fits', 'needs-changes': 'needs changes', 'does-not-fit': 'does not fit' } as const;

export function formatFit(fit: Fit, c: Colors): string {
  const { project } = fit;
  const mark = { ok: c.green('ok     '), warn: c.yellow('check  '), problem: c.red('problem') };
  const paint = fit.verdict === 'fits' ? c.green : fit.verdict === 'needs-changes' ? c.yellow : c.red;
  const stack = [...project.frameworks, project.react && `React ${project.react}`, project.tailwind && `Tailwind ${project.tailwind}`, project.typescript && 'TypeScript', project.packageManager].filter(Boolean);
  const lines = [`${c.bold(fit.name)}  ${c.cyan(fit.id)}  ${paint(VERDICT[fit.verdict])}`, c.dim(`${project.name ?? project.dir}: ${stack.join(', ') || 'no known framework'}`)];

  if (fit.packages.length) lines.push('', c.bold('Packages'));
  for (const p of fit.packages) {
    const state = p.status === 'ok' ? mark.ok : p.status === 'missing' ? c.yellow('missing') : p.status === 'conflict' ? c.red('version') : mark.warn;
    lines.push(`  ${state}  ${p.name}${p.wanted ? ` ${p.wanted}` : ''}${p.have ? c.dim(`  you have ${p.have}`) : ''}${p.note ? c.dim(`  ${p.note}`) : ''}`);
  }
  if (fit.local.length) lines.push('', c.bold('Local files'));
  for (const l of fit.local) {
    const state = l.status === 'present' ? mark.ok : l.status === 'missing' ? c.yellow('missing') : mark.warn;
    lines.push(`  ${state}  ${l.import ?? l.name}${l.path ? c.dim(`  ${l.path}`) : ''}${l.importAs && l.import ? c.dim(`  import it from ${l.importAs}`) : ''}${l.componentId ? c.dim(`  in motif as ${l.componentId}`) : ''}${l.note ? c.dim(`  ${l.note}`) : ''}`);
  }
  if (fit.checks.length) lines.push('', c.bold('Checks'));
  for (const check of fit.checks) lines.push(`  ${mark[check.level]}  ${check.message}`);
  if (fit.install) lines.push('', `${c.dim('install')} ${fit.install}`);
  lines.push('', `${c.dim('licence')} ${fit.licenseGuidance}`);
  for (const note of fit.notes) lines.push(`${c.dim('note   ')} ${note}`);
  return lines.join('\n');
}
