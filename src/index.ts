/** Library entry point. The CLI and MCP server are built on these exports. */
export { Motif, licenseGuidance } from './core/motif.js';
export type { AddSourceInput, AddSourceResult, ComponentSource, UpdateResult } from './core/motif.js';
export { createMcpServer, runMcpServer } from './mcp/server.js';
export { runCli } from './cli/run.js';
export { MotifError, ExitCode } from './shared/errors.js';
export type * from './shared/types.js';
export { VERSION } from './version.js';
