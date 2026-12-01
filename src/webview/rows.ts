import type { ChangesRow, CommitRow, FileChange, HistoryRow } from '../protocol';

/** One rendered row; file rows are ordinary rows so the list stays flat. */
export type ViewRow =
  | { readonly kind: 'commit'; readonly commit: CommitRow }
  | { readonly kind: 'changes'; readonly changes: ChangesRow }
  | { readonly kind: 'file'; readonly commit: CommitRow; readonly file: FileChange };

export function flattenRows(
  rows: readonly HistoryRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
): ViewRow[] {
  return rows.flatMap((row): ViewRow[] => {
    if ('direction' in row) {
      return [{ kind: 'changes', changes: row }];
    }
    const changes = (expanded.has(row.hash) ? files.get(row.hash) : undefined) ?? [];
    return [{ kind: 'commit', commit: row }, ...changes.map((file): ViewRow => ({ kind: 'file', commit: row, file }))];
  });
}
