import type { CommitRef, RefFilter } from '../protocol';
import { GitError, runGit } from './git';

/** A ref the graph can draw from, and its commit; `commit`: detached HEAD, `id` and `name` are its hash. */
export interface HistoryRef extends Pick<CommitRef, 'id' | 'name'> {
  readonly kind: CommitRef['kind'] | 'commit';
  /** Absent on an unborn branch. */
  readonly revision?: string;
}

/** The repository's refs, and the three Auto draws, resolved like the built-in Git extension's history provider. */
export interface RepositoryRefs {
  /** Branches, remote branches and tags pointing at commits. */
  readonly all: readonly HistoryRef[];
  readonly current: HistoryRef;
  readonly upstream: HistoryRef | undefined;
  /** Remote branch the current branch was created from (`Repository.getBranchBase`), unless it is the upstream. */
  readonly base: HistoryRef | undefined;
}

const KIND_BY_PREFIX = [
  ['refs/heads/', 'branch'],
  ['refs/remotes/', 'remote'],
  ['refs/tags/', 'tag'],
] as const;

const REF_FORMAT = ['%(refname)', '%(objectname)', '%(*objectname)', '%(objecttype)', '%(*objecttype)', '%(upstream)', '%(symref)'];

export async function readRefs(gitPath: string, cwd: string, signal: AbortSignal): Promise<RepositoryRefs> {
  const git = (command: string, ...args: readonly string[]): Promise<string> => runGit(gitPath, cwd, command, args, signal);
  const [refLines, branch] = await Promise.all([
    git('for-each-ref', `--format=${REF_FORMAT.join('%00')}`, 'refs/heads', 'refs/remotes', 'refs/tags'),
    git('branch', '--show-current'),
  ]);

  const byId = new Map<string, HistoryRef>();
  const upstreamOf = new Map<string, string>();
  const symrefs = new Map<string, string>();
  for (const line of lines(refLines)) {
    const [id = '', object = '', peeled = '', type = '', peeledType = '', upstream = '', symref = ''] = line.split('\0');
    const prefix = KIND_BY_PREFIX.find(([p]) => id.startsWith(p));
    if (symref !== '') {
      symrefs.set(id, symref);
    } else if (prefix !== undefined && (peeledType || type) === 'commit') {
      byId.set(id, { id, name: id.slice(prefix[0].length), kind: prefix[1], revision: peeled || object });
      upstreamOf.set(id, upstream);
    }
  }
  const remoteBranch = (id: string | undefined): HistoryRef | undefined => {
    const ref = id === undefined ? undefined : byId.get(id);
    return ref?.kind === 'remote' ? ref : undefined;
  };
  /** `Repository.getBranch`: a local branch wins over a remote branch of the same short name. */
  const getBranch = (name: string): HistoryRef | undefined => byId.get(`refs/heads/${name}`) ?? byId.get(`refs/remotes/${name}`);

  const branchName = branch.trim();
  if (branchName === '') {
    const hash = (await git('rev-parse', 'HEAD')).trim();
    const current: HistoryRef = { id: hash, name: hash, kind: 'commit', revision: hash };
    return { all: [...byId.values()], current, upstream: undefined, base: undefined };
  }
  const currentId = `refs/heads/${branchName}`;
  const current: HistoryRef = { ...(byId.get(currentId) ?? { id: currentId, name: branchName }), kind: 'head' };
  if (byId.has(currentId)) {
    byId.set(currentId, current);
  }
  const upstreamId = upstreamOf.get(currentId);
  const upstreamRef = upstreamId === undefined ? undefined : byId.get(upstreamId);
  const upstream = upstreamRef?.kind === 'tag' ? undefined : upstreamRef;

  const branchBase = async (): Promise<HistoryRef | undefined> => {
    // The built-in Git extension caches its base here; the graph is read-only and never writes it.
    const configured = (await git('config', '--default=', '--get', `branch.${branchName}.vscode-merge-base`)).trim();
    const fromConfig = remoteBranch(getBranch(configured)?.id);
    if (fromConfig !== undefined) {
      return fromConfig;
    }
    const source = await createdFrom(git, branchName);
    const sourceRef = source === undefined ? undefined : getBranch(source);
    const fromReflog = sourceRef?.kind === 'branch' || sourceRef?.kind === 'head' ? remoteBranch(upstreamOf.get(sourceRef.id)) : remoteBranch(sourceRef?.id);
    if (fromReflog !== undefined) {
      return fromReflog;
    }
    const remotes = lines(await git('remote'));
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    return remote === undefined ? undefined : remoteBranch(symrefs.get(`refs/remotes/${remote}/HEAD`));
  };
  const base = current.revision === undefined ? undefined : await branchBase();
  return { all: [...byId.values()], current, upstream, base: base?.id === upstream?.id ? undefined : base };
}

/** The branch or commit `branch` was created from, per its reflog and, when created from HEAD, HEAD's reflog. */
async function createdFrom(
  git: (command: string, ...args: readonly string[]) => Promise<string>,
  branch: string,
): Promise<string | undefined> {
  const createdPrefix = 'branch: Created from ';
  const created = lines(await git('reflog', 'show', '--format=%gs', `--grep-reflog=${createdPrefix}`, `refs/heads/${branch}`));
  if (created.length !== 1 || created[0] === undefined) {
    return undefined;
  }
  const source = created[0].slice(createdPrefix.length);
  if (source !== 'HEAD') {
    return source;
  }
  const checkouts = lines(await git('reflog', 'show', '--format=%gs', '--grep-reflog=checkout: moving from ', 'HEAD'));
  const oldest = checkouts.filter((checkout) => checkout.endsWith(` to ${branch}`)).at(-1);
  return oldest === undefined ? undefined : /^checkout: moving from (\S+) to /.exec(oldest)?.[1];
}

/** Best common ancestor of the current branch and its upstream; absent when either is missing or they share no history. */
export async function readMergeBase(gitPath: string, cwd: string, refs: RepositoryRefs, signal: AbortSignal): Promise<string | undefined> {
  const current = refs.current.revision;
  const upstream = refs.upstream?.revision;
  if (current === undefined || upstream === undefined) {
    return undefined;
  }
  try {
    return (await runGit(gitPath, cwd, 'merge-base', [current, upstream], signal)).trim();
  } catch (error) {
    // Exit code 1: no common ancestor.
    if (error instanceof GitError && error.exitCode === 1) {
      return undefined;
    }
    throw error;
  }
}

/** `filter` with refs that no longer exist dropped; Auto when none of its refs exist. */
export function normalizeRefFilter(refs: RepositoryRefs, filter: RefFilter): RefFilter {
  if (typeof filter === 'string') {
    return filter;
  }
  const existing = filter.filter((id) => refs.all.some((ref) => ref.id === id));
  return existing.length > 0 ? existing : 'auto';
}

/** The refs the graph draws for `filter`. */
export function selectRefs(refs: RepositoryRefs, filter: RefFilter): readonly HistoryRef[] {
  const normalized = normalizeRefFilter(refs, filter);
  if (normalized === 'auto') {
    return [refs.current, refs.upstream, refs.base].filter((ref) => ref !== undefined);
  }
  if (normalized === 'all') {
    return refs.all;
  }
  const ids = new Set(normalized);
  return refs.all.filter((ref) => ids.has(ref.id));
}

function lines(output: string): string[] {
  return output.split('\n').filter((line) => line !== '');
}
