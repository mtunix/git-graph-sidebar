import type { CommitRow, FileChange } from '../protocol';

/** One rendered row; file rows are ordinary rows so the list stays flat. */
export type ViewRow =
  | { readonly kind: 'commit'; readonly commit: CommitRow }
  | { readonly kind: 'file'; readonly commit: CommitRow; readonly file: FileChange };

export function flattenRows(
  commits: readonly CommitRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
): ViewRow[] {
  return commits.flatMap((commit): ViewRow[] => {
    const changes = (expanded.has(commit.hash) ? files.get(commit.hash) : undefined) ?? [];
    return [{ kind: 'commit', commit }, ...changes.map((file): ViewRow => ({ kind: 'file', commit, file }))];
  });
}
