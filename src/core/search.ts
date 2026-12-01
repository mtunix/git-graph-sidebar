import type { SearchResultRow } from '../protocol';
import { parseDecorations } from './decorations';
import { epochMilliseconds, GitFieldStream } from './git';
import type { CompiledSearch, SearchCommit } from './searchQuery';

export interface SearchRunOptions {
  readonly gitPath: string;
  readonly repositoryRoot: string;
  /** Revisions whose history is searched; none searches nothing. */
  readonly revisions: readonly string[];
  /** Most commits read per batch; a batch takes what git printed so far. Each batch's matches arrive in one `onMatches`. */
  readonly batchSize: number;
  readonly signal: AbortSignal;
  /** Newest first. */
  readonly onMatches: (rows: SearchResultRow[]) => void;
}

/** Hash, subject, body, author, committer, refs, author name, author date; `readRecord` reads them by position. */
const FIELDS = ['%H', '%s', '%b', '%an <%ae>', '%cn <%ce>', '%D', '%an', '%at'];

/**
 * Streams the revisions' history, as limited by `logArgs`, through `matches`.
 * Text matching runs here, not in `git log --grep/--author`, which can't AND "any field" terms.
 */
export async function searchHistory(
  { logArgs, matches }: CompiledSearch,
  { gitPath, repositoryRoot, revisions, batchSize, signal, onMatches }: SearchRunOptions,
): Promise<void> {
  if (revisions.length === 0) {
    return;
  }
  // Date order, not the graph's topo order, which reads the whole history before printing the first commit.
  const args = ['-z', '--decorate=full', `--format=${FIELDS.join('%x00')}`, '--stdin', ...logArgs];
  const log = new GitFieldStream(gitPath, repositoryRoot, 'log', args, signal, revisions.join('\n'));
  const batchFields = FIELDS.length * batchSize;
  for (;;) {
    const fields = await log.read(batchFields, FIELDS.length);
    signal.throwIfAborted();
    if (fields.length === 0) {
      return;
    }
    const rows: SearchResultRow[] = [];
    for (let i = 0; i + FIELDS.length <= fields.length; i += FIELDS.length) {
      const { commit, row } = readRecord(fields.slice(i, i + FIELDS.length));
      if (matches(commit)) {
        rows.push(row);
      }
    }
    if (rows.length > 0) {
      onMatches(rows);
    }
  }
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
