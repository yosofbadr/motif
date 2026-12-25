#!/usr/bin/env node
// node:sqlite prints an ExperimentalWarning on some Node versions. It is noise
// for CLI users and would corrupt nothing, but it clutters stderr.
const originalEmit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const message = typeof warning === 'string' ? warning : warning.message;
  if (/SQLite is an experimental feature/i.test(message)) return;
  return (originalEmit as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

// Older versions have node:sqlite without FTS5, the full-text search the index uses.
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 16) || major === 23) {
  process.stderr.write(`error Motif needs Node.js 24.11 or later, or 22.18 or later on version 22. This is ${process.versions.node}.\n`);
  process.exit(1);
}

const { runCli } = await import('./run.js');
// Setting the exit code does not exit, so the MCP server keeps running until stdin closes.
process.exitCode = await runCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  cwd: process.cwd(),
  isTTY: Boolean(process.stdout.isTTY),
});
