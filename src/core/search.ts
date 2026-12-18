import type { SearchResultRow } from '../protocol';
import { parseDecorations } from './decorations';
import { epochMilliseconds, GitFieldStream, parseParentIds } from './git';
import type { ISCMHistoryItem } from './laneLayout';
import { RegexMatcher } from './regexMatcher';
import type { CommitMatching, CompiledSearch, SearchCommit } from './searchQuery';

/** A `git log` over the revisions' history, read in batches. */
export interface HistoryWalk {
  readonly gitPath: string;
  readonly repositoryRoot: string;
  /** Revisions whose history is walked; none walks nothing. */
  readonly revisions: readonly string[];
  /** Most commits read per batch; a batch takes what git printed so far. */
  readonly batchSize: number;
  readonly signal: AbortSignal;
}

export interface SearchRunOptions extends HistoryWalk {
  /** Newest first; once per batch with matches. */
  readonly onMatches: (rows: SearchResultRow[]) => void;
}

/** Hash, subject, body, author, committer, refs, author name, author date; `readRecord` reads them by position. */
const FIELDS = ['%H', '%s', '%b', '%an <%ae>', '%cn <%ce>', '%D', '%an', '%at'];

/**
 * Streams the revisions' history, as limited by `logArgs`, through `matching`.
 * Text matching runs here, not in `git log --grep/--author`, which can't AND "any field" terms.
 */
export async function searchHistory(
  { logArgs, matching }: CompiledSearch,
  { gitPath, repositoryRoot, revisions, batchSize, signal, onMatches }: SearchRunOptions,
): Promise<void> {
  if (revisions.length === 0) {
    return;
  }
  // Date order, not the graph's topo order, which reads the whole history before printing the first commit.
  const args = ['-z', '--decorate=full', `--format=${FIELDS.join('%x00')}`, '--stdin', ...logArgs];
  const log = new GitFieldStream(gitPath, repositoryRoot, 'log', args, signal, revisions.join('\n'));
  const matcher = openMatcher(matching, signal);
  const batchFields = FIELDS.length * batchSize;
  try {
    for (;;) {
      const fields = await log.read(batchFields, FIELDS.length);
      signal.throwIfAborted();
      if (fields.length === 0) {
        return;
      }
      const records: ReturnType<typeof readRecord>[] = [];
      for (let i = 0; i + FIELDS.length <= fields.length; i += FIELDS.length) {
        records.push(readRecord(fields.slice(i, i + FIELDS.length)));
      }
      const matched = await matcher.match(records.map(({ commit }) => commit));
      const rows = records.filter((_, index) => matched[index]).map(({ row }) => row);
      if (rows.length > 0) {
        onMatches(rows);
      }
    }
  } finally {
    matcher.close();
  }
}

/** Plain text can't backtrack: it matches on this thread, without a worker's start-up. */
function openMatcher(matching: CommitMatching, signal: AbortSignal): Pick<RegexMatcher, 'match' | 'close'> {
  if (matching.regex) {
    return new RegexMatcher(matching.terms, signal);
  }
  return { match: (commits) => Promise.resolve(commits.map(matching.matches)), close: () => undefined };
}

/** What the query matches, and the row shown when it does. */
function readRecord([hash = '', subject = '', body = '', author = '', committer = '', refs = '', authorName = '', authorTime = '']: readonly string[]): {
  readonly commit: SearchCommit;
  readonly row: SearchResultRow;
} {
  return {
    commit: { hash, subject, body: body.trimEnd(), author, committer },
    row: { hash, subject, refs: parseDecorations(refs), author: authorName, authorDate: epochMilliseconds(authorTime) },
  };
}

/** The matches newest first in topological order, their parents their nearest matching ancestors that no other parent
 * reaches, first parent's first. */
export async function readMatchGraph(
  matches: ReadonlySet<string>,
  { gitPath, repositoryRoot, revisions, batchSize, signal }: HistoryWalk,
): Promise<ISCMHistoryItem[]> {
  if (revisions.length === 0) {
    return [];
  }
  const log = new GitFieldStream(gitPath, repositoryRoot, 'log', ['-z', '--topo-order', '--format=%H%x00%P', '--stdin'], signal, revisions.join('\n'));
  // Holds only the unread commits a match's hidden ancestry reached: per commit, the matches waiting on it.
  const waiting = new Map<string, Paths>();
  // Per match, its nearest matching ancestors.
  const found = new Map<string, Paths>();
  const walkPositions = new Map<string, number>();
  for (;;) {
    const fields = await log.read(2 * batchSize, 2);
    signal.throwIfAborted();
    if (fields.length === 0) {
      break;
    }
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const id = fields[i] ?? '';
      const parentIds = parseParentIds(fields[i + 1]);
      const waiters = waiting.get(id);
      waiting.delete(id);
      if (waiters !== undefined && waiters.size > 1) {
        dropRedundant(waiters, found, walkPositions);
      }
      if (matches.has(id)) {
        for (const [match, path] of waiters ?? []) {
          found.get(match)?.set(id, path);
        }
        found.set(id, new Map());
        walkPositions.set(id, walkPositions.size);
        parentIds.forEach((parentId, index) => {
          addPaths(waiting, parentId, [[id, [index]]]);
        });
      } else if (waiters !== undefined) {
        const [parentId] = parentIds;
        if (parentIds.length === 1 && parentId !== undefined && !waiting.has(parentId)) {
          waiting.set(parentId, waiters);
          continue;
        }
        parentIds.forEach((parentId, index) => {
          addPaths(waiting, parentId, parentIds.length === 1 ? waiters : [...waiters].map(([match, path]) => [match, [...path, index]]));
        });
      }
    }
  }
  // In walk order: topological.
  return [...found].map(([id, parents]) => ({
    id,
    parentIds: [...parents].sort(([, path1], [, path2]) => comparePaths(path1, path2)).map(([parentId]) => parentId),
  }));
}

/** Commit → the parent indices its path took at the match and at each hidden merge. */
type Paths = Map<string, readonly number[]>;

/** Drops the waiting matches that reach another one: what they would find from here, that one finds too. */
function dropRedundant(waiters: Paths, found: ReadonlyMap<string, Paths>, walkPositions: ReadonlyMap<string, number>): void {
  const matches = [...waiters.keys()];
  for (const match of matches) {
    if (matches.some((other) => other !== match && reaches(match, other, found, walkPositions))) {
      waiters.delete(match);
    }
  }
}

/** Whether `to` is a matching ancestor of `from`, along the links found so far. */
function reaches(from: string, to: string, found: ReadonlyMap<string, Paths>, walkPositions: ReadonlyMap<string, number>): boolean {
  // A link only leads further down the walk: matches walked after `to` can't lead to it.
  const limit = walkPositions.get(to) ?? -1;
  const seen = new Set([from]);
  const stack = [from];
  for (let match = stack.pop(); match !== undefined; match = stack.pop()) {
    for (const parent of found.get(match)?.keys() ?? []) {
      if (parent === to) {
        return true;
      }
      if ((walkPositions.get(parent) ?? Infinity) < limit && !seen.has(parent)) {
        seen.add(parent);
        stack.push(parent);
      }
    }
  }
  return false;
}

/** Keeps each commit's first-parent-most path. */
function addPaths(waiting: Map<string, Paths>, commit: string, paths: Iterable<readonly [string, readonly number[]]>): void {
  let at = waiting.get(commit);
  if (at === undefined) {
    at = new Map();
    waiting.set(commit, at);
  }
  for (const [match, path] of paths) {
    const kept = at.get(match);
    if (kept === undefined || comparePaths(path, kept) < 0) {
      at.set(match, path);
    }
  }
}

function comparePaths(path1: readonly number[], path2: readonly number[]): number {
  for (let i = 0; i < Math.min(path1.length, path2.length); i++) {
    const difference = (path1[i] ?? 0) - (path2[i] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return path1.length - path2.length;
}
