import fs from 'node:fs';

/**
 * One `motif clips` run at a time holds `<home>/clips.lock`. A second run
 * leaves its sources in `<home>/clips.pending` for the first.
 */

export interface Lock {
  release(): void;
}

/** Take the lock, or return null while a live process holds it. A lock left by a dead process is taken over. */
export function acquireLock(file: string): Lock | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return { release: () => fs.rmSync(file, { force: true }) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = lockHolder(file);
      if (pid && alive(pid)) return null;
      fs.rmSync(file, { force: true });
    }
  }
  return null;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Sources waiting for the run that holds the lock. A run that finds the lock
 * taken leaves its sources here (`*` for all) and exits; the holder takes them
 * before it releases the lock.
 */
export function queuePending(file: string, sources: string[]): void {
  fs.appendFileSync(file, `${sources.length ? sources.join('\n') : '*'}\n`);
}

/** The waiting sources, emptying the file: null when none wait, [] for all sources. */
export function takePending(file: string): string[] | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
    fs.rmSync(file, { force: true });
  } catch {
    return null;
  }
  const lines = [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];
  if (lines.length === 0) return null;
  return lines.includes('*') ? [] : lines;
}

/** The pid in a lock file, if any. */
export function lockHolder(file: string): number | null {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}
