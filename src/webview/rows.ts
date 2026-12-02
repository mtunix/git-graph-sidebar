import type { ChangesRow, CommitRow, FileChange, FileLayout, HistoryRow, SearchResultRow } from '../protocol';
import { fileTree, type FileTreeEntry } from './fileTree';

/** A commit of the graph, or a Filter-mode search result, which has no lanes until the search's graph arrives. */
export type ListedCommit = CommitRow | SearchResultRow;

/** Where a row sits among its siblings, counted from 1, for screen readers; history rows have no known count. */
interface TreePosition {
  readonly position: number;
}

interface ChildPosition extends TreePosition {
  readonly setSize: number;
}

/** One rendered row; file rows are ordinary rows so the list stays flat. */
export type ViewRow<C extends ListedCommit = CommitRow> =
  | ({ readonly kind: 'commit'; readonly commit: C } & TreePosition)
  | ({ readonly kind: 'changes'; readonly changes: ChangesRow } & TreePosition)
  /** `depth`: tree layout only. */
  | ({ readonly kind: 'file'; readonly commit: C; readonly file: FileChange; readonly depth?: number } & ChildPosition)
  | (Extract<FileTreeEntry, { kind: 'folder' }> & { readonly commit: C } & ChildPosition);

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

/** The tree level, from 1 for history rows. */
export function rowLevel(row: ViewRow<ListedCommit>): number {
  return row.kind === 'commit' || row.kind === 'changes' ? 1 : 2 + (row.depth ?? 0);
}

export function flattenRows(
  rows: readonly HistoryRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow[] {
  return rows.flatMap((row, index): ViewRow[] =>
    'direction' in row ? [{ kind: 'changes', changes: row, position: index + 1 }] : withFiles(row, index + 1, expanded, files, layout, compactFolders),
  );
}

export function flattenResults(
  results: readonly ListedCommit[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow<ListedCommit>[] {
  return results.flatMap((result, index) => withFiles(result, index + 1, expanded, files, layout, compactFolders));
}

/** The commit's row, and its files' when it is expanded. */
function withFiles<C extends ListedCommit>(
  commit: C,
  position: number,
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow<C>[] {
  const changes = (expanded.has(commit.hash) ? files.get(commit.hash) : undefined) ?? [];
  const fileRows =
    layout === 'tree'
      ? withSiblingPositions(fileTree(changes, compactFolders)).map((entry): ViewRow<C> => ({ ...entry, commit }))
      : changes.map((file, i): ViewRow<C> => ({ kind: 'file', commit, file, position: i + 1, setSize: changes.length }));
  return [{ kind: 'commit', commit, position }, ...fileRows];
}

/** Numbers rows listed depth-first among their siblings. */
function withSiblingPositions<T extends { readonly depth: number }>(entries: readonly T[]): (T & ChildPosition)[] {
  // Per depth, the sibling group still open there; a row at a depth closes the deeper ones.
  const open: { size: number }[] = [];
  const placed = entries.map((entry) => {
    open.length = Math.min(open.length, entry.depth + 1);
    const group = (open[entry.depth] ??= { size: 0 });
    group.size++;
    return { entry, group, position: group.size };
  });
  return placed.map(({ entry, group, position }) => ({ ...entry, position, setSize: group.size }));
}
