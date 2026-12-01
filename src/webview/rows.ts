import type { ChangesRow, CommitRow, FileChange, FileLayout, HistoryRow } from '../protocol';
import { fileTree, type FileTreeEntry } from './fileTree';

/** One rendered row; file rows are ordinary rows so the list stays flat. */
export type ViewRow =
  | { readonly kind: 'commit'; readonly commit: CommitRow }
  | { readonly kind: 'changes'; readonly changes: ChangesRow }
  /** `depth`: tree layout only. */
  | { readonly kind: 'file'; readonly commit: CommitRow; readonly file: FileChange; readonly depth?: number }
  | (Extract<FileTreeEntry, { kind: 'folder' }> & { readonly commit: CommitRow });

/** Unique among the rows of one history. */
export function rowKey(row: ViewRow): string {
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
  return rows.flatMap((row): ViewRow[] => {
    if ('direction' in row) {
      return [{ kind: 'changes', changes: row }];
    }
    const changes = (expanded.has(row.hash) ? files.get(row.hash) : undefined) ?? [];
    const fileRows =
      layout === 'tree'
        ? fileTree(changes).map((entry): ViewRow => ({ ...entry, commit: row }))
        : changes.map((file): ViewRow => ({ kind: 'file', commit: row, file }));
    return [{ kind: 'commit', commit: row }, ...fileRows];
  });
}
