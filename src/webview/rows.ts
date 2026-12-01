import type { ChangesRow, CommitRow, FileChange, FileLayout, HistoryRow, SearchResultRow } from '../protocol';
import { fileTree, type FileTreeEntry } from './fileTree';

/** A commit of the graph, or a Filter-mode search result, which has no lanes or refs. */
export type ListedCommit = CommitRow | SearchResultRow;

/** One rendered row; file rows are ordinary rows so the list stays flat. */
export type ViewRow<C extends ListedCommit = CommitRow> =
  | { readonly kind: 'commit'; readonly commit: C }
  | { readonly kind: 'changes'; readonly changes: ChangesRow }
  /** `depth`: tree layout only. */
  | { readonly kind: 'file'; readonly commit: C; readonly file: FileChange; readonly depth?: number }
  | (Extract<FileTreeEntry, { kind: 'folder' }> & { readonly commit: C });

/** Unique among the rows of one list. */
export function rowKey(row: ViewRow<ListedCommit>): string {
  switch (row.kind) {
    case 'commit':
      return row.commit.hash;
    case 'changes':
      return row.changes.direction;
    case 'file':
      return `${row.commit.hash}:${row.file.path}`;
    case 'folder':
      return `${row.commit.hash}:${row.path}/`;
  }
}

export function flattenRows(
  rows: readonly HistoryRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
): ViewRow[] {
  return rows.flatMap((row): ViewRow[] => ('direction' in row ? [{ kind: 'changes', changes: row }] : withFiles(row, expanded, files, layout)));
}

export function flattenResults(
  results: readonly SearchResultRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
): ViewRow<SearchResultRow>[] {
  return results.flatMap((result) => withFiles(result, expanded, files, layout));
}

/** The commit's row, and its files' when it is expanded. */
function withFiles<C extends ListedCommit>(
  commit: C,
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
): ViewRow<C>[] {
  const changes = (expanded.has(commit.hash) ? files.get(commit.hash) : undefined) ?? [];
  const fileRows =
    layout === 'tree'
      ? fileTree(changes).map((entry): ViewRow<C> => ({ ...entry, commit }))
      : changes.map((file): ViewRow<C> => ({ kind: 'file', commit, file }));
  return [{ kind: 'commit', commit }, ...fileRows];
}
