import type { FileChange } from '../protocol';
import { runGit } from './git';
import type { Comparison, ShownComparison } from './revision';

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

/** The files of the diff `shown` names; undefined when it names none. */
export async function readShownFiles(gitPath: string, cwd: string, shown: ShownComparison, signal: AbortSignal): Promise<ComparedFiles | undefined> {
  const { commit, direction, base } = shown;
  if (direction === undefined) {
    return commit === undefined ? undefined : readCommitFiles(gitPath, cwd, commit, base, signal);
  }
  // `toRevisionUri` names every range's base.
  if (base === undefined) {
    return undefined;
  }
  if (commit === undefined) {
    return direction === 'comparison' ? readComparedFiles(gitPath, cwd, { base, direction }, signal) : undefined;
  }
  return readComparedFiles(gitPath, cwd, { commit, base, direction }, signal);
}

/** Changes of `comparison.commit` against its base (none: the empty tree), with renames; of the working tree, with its
 * untracked files as added. */
export async function readComparedFiles(gitPath: string, cwd: string, comparison: Comparison, signal: AbortSignal): Promise<ComparedFiles> {
  const { commit, base } = comparison;
  if (commit === undefined) {
    return { ...comparison, files: await readWorkingTreeFiles(gitPath, cwd, base, signal) };
  }
  const diffArgs = ['--no-commit-id', '-r', '-z', '-M', '--raw', '--numstat', ...(base === undefined ? ['--root', commit] : [base, commit]), '--'];
  return { ...comparison, files: parseRawNumstat(await runGit(gitPath, cwd, 'diff-tree', diffArgs, signal)) };
}

/** `git diff` without the user's diff drivers, textconv and colour; unlike plumbing `diff-index`, it refreshes stat-dirty
 * files, which would list as modified. */
export const WORKING_TREE_DIFF_ARGS = ['--no-ext-diff', '--no-textconv', '--no-color', '-M'];

/** Changes of the working tree against `base`, tracked or not; untracked files have no line counts. */
async function readWorkingTreeFiles(gitPath: string, cwd: string, base: string, signal: AbortSignal): Promise<FileChange[]> {
  const [diff, untracked] = await Promise.all([
    runGit(gitPath, cwd, 'diff', [...WORKING_TREE_DIFF_ARGS, '-z', '--raw', '--numstat', base, '--'], signal),
    runGit(gitPath, cwd, 'ls-files', ['-z', '--others', '--exclude-standard'], signal),
  ]);
  // A nested repository lists as its directory, with a trailing slash.
  const untrackedPaths = new Set(untracked.split('\0').filter((path) => path !== '' && !path.endsWith('/')));
  // `git rm --cached` leaves a file deleted from the index and untracked on disk: it is the base's file, changed.
  const tracked = parseRawNumstat(diff).map((file): FileChange =>
    file.status === 'D' && untrackedPaths.delete(file.path) ? { status: 'M', path: file.path } : file,
  );
  const added = [...untrackedPaths].map((path): FileChange => ({ status: 'A', path }));
  return [...tracked, ...added].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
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
