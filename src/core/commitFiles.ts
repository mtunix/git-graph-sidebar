import type { FileChange } from '../protocol';
import { runGit } from './git';
import { shownComparison, type Comparison, type RevisionFile } from './revision';

export type ComparedFiles = Comparison & { readonly files: readonly FileChange[] };

/** Changes of `hash` against `parent`, or its first parent (root commits: against the empty tree), with renames; rejects
 * a `parent` that `hash` does not have. */
export async function readCommitFiles(gitPath: string, cwd: string, hash: string, parent: string | undefined, signal: AbortSignal): Promise<ComparedFiles> {
  const [, ...parents] = (await runGit(gitPath, cwd, 'rev-list', ['--parents', '--max-count=1', hash, '--'], signal)).trim().split(' ');
  if (parent !== undefined && !parents.includes(parent)) {
    throw new Error(`${parent} is not a parent of ${hash}`);
  }
  return readComparedFiles(gitPath, cwd, { commit: hash, base: parent ?? parents[0], parents }, signal);
}

/** The files of the diff whose right side is `file`; undefined for a left side. */
export async function readShownFiles(gitPath: string, file: RevisionFile, signal: AbortSignal): Promise<ComparedFiles | undefined> {
  const shown = shownComparison(file);
  if (shown === undefined) {
    return undefined;
  }
  const { commit, direction, base } = shown;
  if (direction === undefined) {
    return readCommitFiles(gitPath, file.repositoryRoot, commit, base, signal);
  }
  // `toRevisionUri` names every range's base.
  return base === undefined ? undefined : readComparedFiles(gitPath, file.repositoryRoot, { commit, base, direction }, signal);
}

/** Changes of `comparison.commit` against its base (none: the empty tree), with renames. */
export async function readComparedFiles(gitPath: string, cwd: string, comparison: Comparison, signal: AbortSignal): Promise<ComparedFiles> {
  const { commit, base } = comparison;
  const diffArgs = ['--no-commit-id', '-r', '-z', '-M', '--raw', '--numstat', ...(base === undefined ? ['--root', commit] : [base, commit]), '--'];
  return { ...comparison, files: parseRawNumstat(await runGit(gitPath, cwd, 'diff-tree', diffArgs, signal)) };
}

/** `-z --raw --numstat`: raw records (status, one path or a rename's two), then one numstat record per raw record,
 * same order: `<added>\t<removed>\t<path>`, a rename's path empty and its two paths following, `-` counts if binary. */
function parseRawNumstat(output: string): FileChange[] {
  const fields = output.split('\0');
  const changes: Omit<FileChange, 'lines'>[] = [];
  let i = 0;
  while (fields[i]?.startsWith(':') === true) {
    const letter = fields[i]?.split(' ')[4]?.charAt(0);
    if (letter === 'R') {
      changes.push({ status: 'R', oldPath: fields[i + 1] ?? '', path: fields[i + 2] ?? '' });
      i += 3;
    } else {
      // T (type change) shows as a modification, like the built-in Git view.
      changes.push({ status: letter === 'A' || letter === 'D' ? letter : 'M', path: fields[i + 1] ?? '' });
      i += 2;
    }
  }
  const files: FileChange[] = [];
  for (const change of changes) {
    const [added, removed, path] = (fields[i] ?? '').split('\t');
    i += path === '' ? 3 : 1;
    files.push(added === '-' ? change : { ...change, lines: { added: Number(added), removed: Number(removed) } });
  }
  return files;
}
