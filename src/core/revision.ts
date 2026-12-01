import { isObjectName } from '../protocol';
import { runGitBytes } from './git';

/** Also declared as the `onFileSystem:` activation event in package.json, so restored diff tabs activate us. */
export const REVISION_SCHEME = 'git-graph-sidebar';

/** A file as of a revision; no revision means the file does not exist on that side (empty document). */
export interface RevisionFile {
  readonly repositoryRoot: string;
  readonly revision?: string;
  /** Repository-relative, `/`-separated. */
  readonly path: string;
}

/** A diff for the host to open: `left` is the first parent's side, `right` the commit's. */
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

export function toRevisionUri(file: RevisionFile): UriParts {
  const query = new URLSearchParams({ repository: file.repositoryRoot });
  if (file.revision !== undefined) {
    query.set('revision', file.revision);
  }
  return { scheme: REVISION_SCHEME, path: `/${file.path}`, query: query.toString() };
}

/** Undefined for any URI `toRevisionUri` cannot have produced. */
export function fromRevisionUri(uri: UriParts): RevisionFile | undefined {
  const query = new URLSearchParams(uri.query);
  const repositoryRoot = query.get('repository');
  const revision = query.get('revision');
  const path = uri.path.slice(1);
  if (uri.scheme !== REVISION_SCHEME || repositoryRoot === null || path === '') {
    return undefined;
  }
  if (revision === null) {
    return { repositoryRoot, path };
  }
  return isObjectName(revision) ? { repositoryRoot, revision, path } : undefined;
}

export async function readRevision(gitPath: string, file: RevisionFile, signal: AbortSignal): Promise<RevisionContent> {
  if (file.revision === undefined) {
    return { kind: 'text', text: '' };
  }
  const content = await runGitBytes(gitPath, file.repositoryRoot, 'show', [`${file.revision}:${file.path}`], signal);
  // Git's own binary heuristic: a NUL byte in the first 8000 bytes.
  return content.subarray(0, 8000).includes(0) ? { kind: 'binary' } : { kind: 'text', text: content.toString('utf8') };
}
