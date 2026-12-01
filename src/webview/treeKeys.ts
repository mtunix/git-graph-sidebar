import { rowLevel, type ListedCommit, type ViewRow } from './rows';

export interface KeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}

/** Shift, Ctrl, Alt or Meta is held. */
export function hasModifier({ shiftKey, ctrlKey, altKey, metaKey }: Omit<KeyInput, 'key'>): boolean {
  return shiftKey || ctrlKey || altKey || metaKey;
}

/** What a key press on the tree does; indices are into the flat row list. */
export type TreeAction =
  | { readonly kind: 'focus'; readonly index: number }
  | { readonly kind: 'toggle'; readonly hash: string }
  | { readonly kind: 'open'; readonly hash: string; readonly path: string; readonly preview: boolean }
  | { readonly kind: 'review'; readonly hash: string; readonly path?: string };

/** VS Code's tree keys for the row at `focused` (-1: none); modified keys are left to VS Code's keybindings. */
export function treeKeyAction(
  input: KeyInput,
  rows: readonly ViewRow<ListedCommit>[],
  focused: number,
  expanded: ReadonlySet<string>,
): TreeAction | undefined {
  if (hasModifier(input) || rows.length === 0) {
    return undefined;
  }
  const { key } = input;
  const row = rows[focused];
  switch (key) {
    case 'ArrowDown':
      return focused < rows.length - 1 ? { kind: 'focus', index: focused + 1 } : undefined;
    case 'ArrowUp':
      return row === undefined ? { kind: 'focus', index: 0 } : focused > 0 ? { kind: 'focus', index: focused - 1 } : undefined;
    case 'ArrowRight': {
      if (row === undefined) {
        return undefined;
      }
      if (row.kind === 'commit' && !expanded.has(row.commit.hash)) {
        return { kind: 'toggle', hash: row.commit.hash };
      }
      // An expanded commit's files may still be loading; folders are always expanded.
      const child = rows[focused + 1];
      return child !== undefined && rowLevel(child) > rowLevel(row) ? { kind: 'focus', index: focused + 1 } : undefined;
    }
    case 'ArrowLeft':
      if (row?.kind === 'file' || row?.kind === 'folder') {
        const level = rowLevel(row);
        for (let parent = focused - 1; parent >= 0; parent--) {
          const candidate = rows[parent];
          if (candidate !== undefined && rowLevel(candidate) < level) {
            return { kind: 'focus', index: parent };
          }
        }
        return undefined;
      }
      return row?.kind === 'commit' && expanded.has(row.commit.hash) ? { kind: 'toggle', hash: row.commit.hash } : undefined;
    case 'Enter':
    case ' ':
      if (row?.kind === 'commit') {
        return { kind: 'toggle', hash: row.commit.hash };
      }
      return row?.kind === 'file' ? { kind: 'open', hash: row.commit.hash, path: row.file.path, preview: key === ' ' } : undefined;
    case 'F7':
      if (row?.kind === 'commit') {
        return { kind: 'review', hash: row.commit.hash };
      }
      return row?.kind === 'file' ? { kind: 'review', hash: row.commit.hash, path: row.file.path } : undefined;
    default:
      return undefined;
  }
}
