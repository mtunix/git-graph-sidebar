import type { FileChange } from '../protocol';
import { WORKING_TREE_DIFF_ARGS } from './commitFiles';
import { runGit } from './git';
import type { Comparison } from './revision';

/** First line (1-based, modified side) of each change `commit` (absent: the working tree) makes to `file` against `base`;
 * an added or deleted file (every file of a root commit) is one change. */
export async function readChangeLines(
  gitPath: string,
  cwd: string,
  { commit, base }: Comparison,
  file: FileChange,
  signal: AbortSignal,
): Promise<number[]> {
  if (file.status === 'A' || file.status === 'D' || base === undefined) {
    return [1];
  }
  const paths = file.oldPath === undefined ? [file.path] : [file.oldPath, file.path];
  const patch =
    commit === undefined
      ? await runGit(gitPath, cwd, 'diff', [...WORKING_TREE_DIFF_ARGS, '-p', '--unified=0', base, '--', ...paths], signal)
      : await runGit(gitPath, cwd, 'diff-tree', ['-p', '--unified=0', '-M', base, commit, '--', ...paths], signal);
  const lines: number[] = [];
  for (const [, start, count] of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    // A deletion (count 0) sits after line `start`; the diff editor shows it above the next line.
    lines.push(count === '0' ? Number(start) + 1 : Number(start));
  }
  return lines;
}
