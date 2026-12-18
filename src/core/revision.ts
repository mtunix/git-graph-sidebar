import { isAbsolute, join, relative, sep, type PlatformPath } from 'node:path';
import { isChangesDirection, isObjectName, type ChangesDirection, type FileChange } from '../protocol';
import { runGitBytes } from './git';

/** Also in package.json: the `onFileSystem:` activation event, so restored diff tabs activate us, and the `when` clauses of
 * the change buttons and keys, which match it on the left side every diff of ours has. */
export const REVISION_SCHEME = 'git-graph-sidebar';

/** A file as of a revision; no revision means the file does not exist on that side (empty document). */
export interface RevisionFile {
  readonly repositoryRoot: string;
  readonly revision?: string;
  /** Repository-relative, `/`-separated. */
  readonly path: string;
  /** The commit whose diff shows this empty side; change stepping finds the commit of a deleted file's diff by it. */
  readonly commit?: string;
  /** The range whose diff shows this file, on its right side; change stepping compares against `base` then. */
  readonly direction?: RangeKind;
  /** On the right side of a range's diff, or of a merge's against a parent other than its first. */
  readonly base?: string;
  /** On either revision side of a Comparison with the working tree; `base` names its left commit. */
  readonly workingTree?: true;
}

/** The working-tree copy of a file: the right side of a Comparison with the working tree. */
export interface WorkingTreeFile {
  readonly absolutePath: string;
}

/** What a diff compares: a commit against one of its parents, or a range: a changes row's tip against the merge base, or
 * the Comparison row's right side against its left. */
export type Comparison = CommitComparison | RangeComparison | WorkingTreeComparison;

/** A changes row's direction, or the Comparison row. */
export type RangeKind = ChangesDirection | 'comparison';

function isRangeKind(value: unknown): value is RangeKind {
  return value === 'comparison' || isChangesDirection(value);
}

export interface CommitComparison {
  readonly commit: string;
  /** One of `parents`; absent for a root commit. */
  readonly base: string | undefined;
  /** First parent first; tells a merge's chosen parent from its first. */
  readonly parents: readonly string[];
  readonly direction?: undefined;
}

export interface RangeComparison {
  /** The tip, or the Comparison's right commit. */
  readonly commit: string;
  /** The merge base, or the Comparison's left commit. */
  readonly base: string;
  readonly direction: RangeKind;
  readonly parents?: undefined;
}

/** The Comparison row's left commit against the working tree. */
export interface WorkingTreeComparison {
  readonly commit?: undefined;
  readonly base: string;
  readonly direction: 'comparison';
  readonly parents?: undefined;
}

/** A diff for the host to open: `left` is the base's side, `right` the commit's or the working tree's. */
export interface DiffRequest {
  readonly comparison: Comparison;
  readonly left: RevisionFile;
  readonly right: RevisionFile | WorkingTreeFile;
  readonly preview: boolean;
}

/** The decoded parts of a URI, as `vscode.Uri.from` takes and `vscode.Uri` exposes them. */
export interface UriParts {
  readonly scheme: string;
  readonly path: string;
  readonly query: string;
}

export type RevisionContent = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'binary' };

/** The diff of `file` as `comparison` changes it. */
export function toDiffRequest(repositoryRoot: string, comparison: Comparison, file: FileChange, preview: boolean): DiffRequest {
  if (comparison.commit === undefined) {
    return workingTreeDiff(repositoryRoot, comparison, file, preview);
  }
  const { commit, base, direction } = comparison;
  const { path } = file;
  const left: RevisionFile =
    file.status === 'A' || base === undefined ? { repositoryRoot, path } : { repositoryRoot, revision: base, path: file.oldPath ?? path };
  const namesBase = base !== undefined && (comparison.direction !== undefined || base !== comparison.parents[0]);
  const range = { ...(direction === undefined ? {} : { direction }), ...(namesBase ? { base } : {}) };
  const right: RevisionFile = file.status === 'D' ? { repositoryRoot, path, commit, ...range } : { repositoryRoot, revision: commit, path, ...range };
  return { comparison, left, right, preview };
}

/** Either revision side names the Comparison: the right side is the file itself, unless deleted. */
function workingTreeDiff(repositoryRoot: string, comparison: WorkingTreeComparison, file: FileChange, preview: boolean): DiffRequest {
  const { base } = comparison;
  const { path } = file;
  const names = { direction: 'comparison', base, workingTree: true } as const;
  const left: RevisionFile =
    file.status === 'A' ? { repositoryRoot, path, ...names } : { repositoryRoot, revision: base, path: file.oldPath ?? path, ...names };
  const right = file.status === 'D' ? { repositoryRoot, path, ...names } : { absolutePath: join(repositoryRoot, path) };
  return { comparison, left, right, preview };
}

/** Which commit or range a diff shows: a commit (`base`: a merge's parent other than its first), a range by its kind and
 * ends, or a Comparison with the working tree, without `commit`. */
export interface ShownComparison {
  readonly commit?: string;
  readonly direction?: RangeKind;
  readonly base?: string;
}

/** The comparison whose diff shows `file` on its right side, or on either side of a working-tree diff; undefined for
 * other left sides. */
export function shownComparison(file: RevisionFile): ShownComparison | undefined {
  const { direction, base } = file;
  if (file.workingTree === true) {
    return base === undefined ? undefined : { direction: 'comparison', base };
  }
  const commit = file.revision ?? file.commit;
  if (commit === undefined) {
    return undefined;
  }
  return { commit, ...(direction === undefined ? {} : { direction }), ...(base === undefined ? {} : { base }) };
}

/** `fsPath` relative to `root`, `/`-separated; undefined outside it. */
export function repositoryPath(
  root: string,
  fsPath: string,
  path: Pick<PlatformPath, 'relative' | 'isAbsolute' | 'sep'> = { relative, isAbsolute, sep },
): string | undefined {
  const inRoot = path.relative(root, fsPath);
  return inRoot === '' || inRoot === '..' || inRoot.startsWith(`..${path.sep}`) || path.isAbsolute(inRoot) ? undefined : inRoot.split(path.sep).join('/');
}

export function toRevisionUri(file: RevisionFile): UriParts {
  const query = new URLSearchParams({ repository: file.repositoryRoot });
  if (file.revision !== undefined) {
    query.set('revision', file.revision);
  }
  if (file.commit !== undefined) {
    query.set('commit', file.commit);
  }
  if (file.direction !== undefined) {
    query.set('direction', file.direction);
  }
  if (file.base !== undefined) {
    query.set('base', file.base);
  }
  if (file.workingTree === true) {
    query.set('workingTree', '1');
  }
  return { scheme: REVISION_SCHEME, path: `/${file.path}`, query: query.toString() };
}

/** Undefined for any URI `toRevisionUri` cannot have produced. */
export function fromRevisionUri(uri: UriParts): RevisionFile | undefined {
  const query = new URLSearchParams(uri.query);
  const repositoryRoot = query.get('repository');
  const revision = query.get('revision') ?? undefined;
  const commit = query.get('commit') ?? undefined;
  const direction = query.get('direction') ?? undefined;
  const base = query.get('base') ?? undefined;
  const workingTree = query.get('workingTree') ?? undefined;
  const path = uri.path.slice(1);
  if (uri.scheme !== REVISION_SCHEME || repositoryRoot === null || path === '') {
    return undefined;
  }
  if ([revision, commit, base].some((name) => name !== undefined && !isObjectName(name))) {
    return undefined;
  }
  if ((direction !== undefined && !isRangeKind(direction)) || (workingTree !== undefined && workingTree !== '1')) {
    return undefined;
  }
  return {
    repositoryRoot,
    path,
    ...(revision === undefined ? {} : { revision }),
    ...(commit === undefined ? {} : { commit }),
    ...(direction === undefined ? {} : { direction }),
    ...(base === undefined ? {} : { base }),
    ...(workingTree === undefined ? {} : { workingTree: true }),
  };
}

export async function readRevision(gitPath: string, file: RevisionFile, signal: AbortSignal): Promise<RevisionContent> {
  if (file.revision === undefined) {
    return { kind: 'text', text: '' };
  }
  const content = await runGitBytes(gitPath, file.repositoryRoot, 'show', [`${file.revision}:${file.path}`], signal);
  // Git's own binary heuristic: a NUL byte in the first 8000 bytes.
  return content.subarray(0, 8000).includes(0) ? { kind: 'binary' } : { kind: 'text', text: content.toString('utf8') };
}
