import { filesOwner, type FilesOwner } from '../protocol';
import { expandable, ownerKey, rowLevel, type ListedCommit, type ViewRow } from './rows';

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
  /** `key`: the `ownerKey` of a commit or changes row. */
  | { readonly kind: 'toggle'; readonly key: string }
  | { readonly kind: 'open'; readonly owner: FilesOwner; readonly path: string; readonly preview: boolean }
  | { readonly kind: 'review'; readonly owner: FilesOwner; readonly path?: string }
  | { readonly kind: 'showInGraph'; readonly hash: string }
  | { readonly kind: 'closeComparison' };

/** VS Code's tree keys for the row at `focused` (-1: none); other modified keys are left to VS Code's keybindings. */
export function treeKeyAction(
  input: KeyInput,
  rows: readonly ViewRow<ListedCommit>[],
  focused: number,
  expanded: ReadonlySet<string>,
): TreeAction | undefined {
  if (rows.length === 0) {
    return undefined;
  }
  const { key } = input;
  const row = rows[focused];
  // Ctrl or Cmd, as VS Code's Search view opens a result to the side.
  if (key === 'Enter' && (input.ctrlKey || input.metaKey) && !input.shiftKey && !input.altKey) {
    return row?.kind === 'commit' ? { kind: 'showInGraph', hash: row.commit.hash } : undefined;
  }
  if (hasModifier(input)) {
    return undefined;
  }
  const owner = expandable(row);
  const ownerExpanded = owner !== undefined && expanded.has(ownerKey(owner));
  switch (key) {
    case 'ArrowDown':
      return focused < rows.length - 1 ? { kind: 'focus', index: focused + 1 } : undefined;
    case 'ArrowUp':
      return row === undefined ? { kind: 'focus', index: 0 } : focused > 0 ? { kind: 'focus', index: focused - 1 } : undefined;
    case 'ArrowRight': {
      if (row === undefined) {
        return undefined;
      }
      if (owner !== undefined && !ownerExpanded) {
        return { kind: 'toggle', key: ownerKey(owner) };
      }
      // An expanded row's files may still be loading; folders are always expanded.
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
      return owner !== undefined && ownerExpanded ? { kind: 'toggle', key: ownerKey(owner) } : undefined;
    case 'Enter':
    case ' ':
      if (owner !== undefined) {
        return { kind: 'toggle', key: ownerKey(owner) };
      }
      return row?.kind === 'file' ? { kind: 'open', owner: filesOwner(row.owner), path: row.file.path, preview: key === ' ' } : undefined;
    case 'F7':
      if (owner !== undefined) {
        return { kind: 'review', owner: filesOwner(owner) };
      }
      return row?.kind === 'file' ? { kind: 'review', owner: filesOwner(row.owner), path: row.file.path } : undefined;
    case 'Delete':
      return row?.kind === 'comparison' ? { kind: 'closeComparison' } : undefined;
    default:
      return undefined;
  }
}
