import { isChangesDirection, isObjectName, type ChangesDirection, type FileChange } from '../protocol';
import { runGitBytes } from './git';

/** Also declared as the `onFileSystem:` activation event in package.json, so restored diff tabs activate us. */
export const REVISION_SCHEME = 'git-graph-sidebar';

/** A file as of a revision; no revision means the file does not exist on that side (empty document). */
export interface RevisionFile {
  readonly repositoryRoot: string;
  readonly revision?: string;
  /** Repository-relative, `/`-separated. */
  readonly path: string;
  /** The commit whose diff shows this empty side; change stepping finds the commit of a deleted file's diff by it. */
  readonly commit?: string;
  /** The changes row whose range the diff shows, on its right side; change stepping compares against `base` then. */
  readonly direction?: ChangesDirection;
  /** On the right side of a range's diff, or of a merge's against a parent other than its first. */
  readonly base?: string;
}

/** What a diff compares: a commit against one of its parents, or a changes row's range, its tip against the merge base. */
export type Comparison = CommitComparison | RangeComparison;

export interface CommitComparison {
  readonly commit: string;
  /** One of `parents`; absent for a root commit. */
  readonly base: string | undefined;
  /** First parent first; tells a merge's chosen parent from its first. */
  readonly parents: readonly string[];
  readonly direction?: undefined;
}

export interface RangeComparison {
  /** The range's tip. */
  readonly commit: string;
  /** The merge base. */
  readonly base: string;
  readonly direction: ChangesDirection;
  readonly parents?: undefined;
}

/** A diff for the host to open: `left` is the base's side, `right` the commit's. */
export interface DiffRequest {
  readonly commit: string;
  readonly left: RevisionFile;
  readonly right: RevisionFile;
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
  const { commit, base, direction } = comparison;
  const { path } = file;
  const left: RevisionFile =
    file.status === 'A' || base === undefined ? { repositoryRoot, path } : { repositoryRoot, revision: base, path: file.oldPath ?? path };
  const namesBase = base !== undefined && (comparison.direction !== undefined || base !== comparison.parents[0]);
  const range = { ...(direction === undefined ? {} : { direction }), ...(namesBase ? { base } : {}) };
  const right: RevisionFile = file.status === 'D' ? { repositoryRoot, path, commit, ...range } : { repositoryRoot, revision: commit, path, ...range };
  return { commit, left, right, preview };
}

/** The commit or range whose diff shows `file` on its right side; undefined for a left side. */
export function shownComparison(file: RevisionFile): Pick<RevisionFile, 'direction' | 'base'> & { readonly commit: string } | undefined {
  const commit = file.revision ?? file.commit;
  if (commit === undefined) {
    return undefined;
  }
  const { direction, base } = file;
  return { commit, ...(direction === undefined ? {} : { direction }), ...(base === undefined ? {} : { base }) };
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
  const path = uri.path.slice(1);
  if (uri.scheme !== REVISION_SCHEME || repositoryRoot === null || path === '') {
    return undefined;
  }
  if ([revision, commit, base].some((name) => name !== undefined && !isObjectName(name))) {
    return undefined;
  }
  if (direction !== undefined && !isChangesDirection(direction)) {
    return undefined;
  }
  return {
    repositoryRoot,
    path,
    ...(revision === undefined ? {} : { revision }),
    ...(commit === undefined ? {} : { commit }),
    ...(direction === undefined ? {} : { direction }),
    ...(base === undefined ? {} : { base }),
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
