import type { FileChange } from '../protocol';
import { runGit } from './git';

/** First line (1-based, modified side) of each change `hash` makes to `file` against `parent`; an added or deleted
 * file (every file of a root commit) is one change. */
export async function readChangeLines(
  gitPath: string,
  cwd: string,
  hash: string,
  parent: string | undefined,
  file: FileChange,
  signal: AbortSignal,
): Promise<number[]> {
  if (file.status === 'A' || file.status === 'D' || parent === undefined) {
    return [1];
  }
  const paths = file.oldPath === undefined ? [file.path] : [file.oldPath, file.path];
  const patch = await runGit(gitPath, cwd, 'diff-tree', ['-p', '--unified=0', '-M', parent, hash, '--', ...paths], signal);
  const lines: number[] = [];
  for (const [, start, count] of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    // A deletion (count 0) sits after line `start`; the diff editor shows it above the next line.
    lines.push(count === '0' ? Number(start) + 1 : Number(start));
  }
  return lines;
}
