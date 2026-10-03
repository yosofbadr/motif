#!/usr/bin/env node
// node:sqlite prints an ExperimentalWarning on some Node versions. It is noise
// for CLI users and would corrupt nothing, but it clutters stderr.
const originalEmit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const message = typeof warning === 'string' ? warning : warning.message;
  if (/SQLite is an experimental feature/i.test(message)) return;
  return (originalEmit as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { runCli } = await import('./run.js');
// Setting the exit code does not exit, so the MCP server keeps running until stdin closes.
process.exitCode = await runCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  cwd: process.cwd(),
  isTTY: Boolean(process.stdout.isTTY),
});
