import {
  filesOwner,
  type ChangesRow,
  type CommitRow,
  type ComparisonRow,
  type FileChange,
  type FileLayout,
  type FilesOwner,
  type HistoryRow,
  type SearchResultRow,
} from '../protocol';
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

/** A row that expands to its files. */
export type FilesRow<C extends ListedCommit = CommitRow> = C | ChangesRow | ComparisonRow;

/** One rendered row; file rows are ordinary rows so the list stays flat. `owner`: the row listing the file. */
export type ViewRow<C extends ListedCommit = CommitRow> =
  | ({ readonly kind: 'commit'; readonly commit: C } & TreePosition)
  | ({ readonly kind: 'changes'; readonly changes: ChangesRow } & TreePosition)
  | ({ readonly kind: 'comparison'; readonly comparison: ComparisonRow } & TreePosition)
  /** `depth`: tree layout only. */
  | ({ readonly kind: 'file'; readonly owner: FilesRow<C>; readonly file: FileChange; readonly depth?: number } & ChildPosition)
  | (Extract<FileTreeEntry, { kind: 'folder' }> & { readonly owner: FilesRow<C> } & ChildPosition);

/** Keys the expanded rows and their files: a commit's hash, a changes row's direction, or a Comparison's two sides. */
export function ownerKey(owner: FilesOwner): string {
  if ('hash' in owner) {
    return owner.hash;
  }
  return 'direction' in owner ? owner.direction : `${owner.left}↔${owner.right ?? 'workingTree'}`;
}

/** Keys file lists: `ownerKey`, and a merge's chosen parent. */
export function filesKey(owner: FilesOwner): string {
  return 'hash' in owner && owner.parent !== undefined ? `${owner.hash}:${owner.parent}` : ownerKey(owner);
}

/** `owner` as messages address it, with the parent chosen for it in `chosenParents`, keyed by hash. */
export function comparedOwner(owner: FilesOwner, chosenParents: ReadonlyMap<string, string>): FilesOwner {
  if (!('hash' in owner)) {
    return filesOwner(owner);
  }
  const parent = chosenParents.get(owner.hash);
  return parent === undefined ? { hash: owner.hash } : { hash: owner.hash, parent };
}

/** The loaded file lists of the `expanded` rows, by `ownerKey`, each against its chosen parent. */
export function listedFiles(
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  chosenParents: ReadonlyMap<string, string>,
): Map<string, readonly FileChange[]> {
  return new Map(
    [...expanded].flatMap((key) => {
      const parent = chosenParents.get(key);
      const listed = files.get(parent === undefined ? key : filesKey({ hash: key, parent }));
      return listed === undefined ? [] : [[key, listed] as const];
    }),
  );
}

/** The row a row expands to the files of; file and folder rows expand to nothing. */
export function expandable<C extends ListedCommit>(row: ViewRow<C> | undefined): FilesRow<C> | undefined {
  switch (row?.kind) {
    case 'commit':
      return row.commit;
    case 'changes':
      return row.changes;
    case 'comparison':
      return row.comparison;
    default:
      return undefined;
  }
}

/** Unique among the rows of one list. */
export function rowKey(row: ViewRow<ListedCommit>): string {
  switch (row.kind) {
    case 'commit':
      return row.commit.hash;
    case 'changes':
      return row.changes.direction;
    case 'comparison':
      return ownerKey(row.comparison);
    case 'file':
      return `${ownerKey(row.owner)}:${row.file.path}`;
    case 'folder':
      return `${ownerKey(row.owner)}:${row.path}/`;
  }
}

/** The tree level, from 1 for history rows. */
export function rowLevel(row: ViewRow<ListedCommit>): number {
  return row.kind === 'file' || row.kind === 'folder' ? 2 + (row.depth ?? 0) : 1;
}

export function flattenRows(
  rows: readonly HistoryRow[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow[] {
  return rows.flatMap((row, index): ViewRow[] => [
    'direction' in row ? { kind: 'changes', changes: row, position: index + 1 } : { kind: 'commit', commit: row, position: index + 1 },
    ...filesOf(row, expanded, files, layout, compactFolders),
  ]);
}

export function flattenResults(
  results: readonly ListedCommit[],
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow<ListedCommit>[] {
  return results.flatMap((result, index): ViewRow<ListedCommit>[] => [
    { kind: 'commit', commit: result, position: index + 1 },
    ...filesOf(result, expanded, files, layout, compactFolders),
  ]);
}

/** The Comparison row, with its files below it when expanded. */
export function flattenComparison(
  comparison: ComparisonRow,
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow<ListedCommit>[] {
  return [{ kind: 'comparison', comparison, position: 1 }, ...filesOf<ListedCommit>(comparison, expanded, files, layout, compactFolders)];
}

/** The rows of `owner`'s files when it is expanded. */
function filesOf<C extends ListedCommit>(
  owner: FilesRow<C>,
  expanded: ReadonlySet<string>,
  files: ReadonlyMap<string, readonly FileChange[]>,
  layout: FileLayout,
  compactFolders: boolean,
): ViewRow<C>[] {
  const key = ownerKey(owner);
  const changes = (expanded.has(key) ? files.get(key) : undefined) ?? [];
  return layout === 'tree'
    ? withSiblingPositions(fileTree(changes, compactFolders)).map((entry): ViewRow<C> => ({ ...entry, owner }))
    : changes.map((file, i): ViewRow<C> => ({ kind: 'file', owner, file, position: i + 1, setSize: changes.length }));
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
