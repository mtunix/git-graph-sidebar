import { describe, expect, it } from 'vitest';
import { GraphColor, type ChangesRow, type CommitRow, type FileChange, type RowGraph } from '../src/protocol';
import { flattenComparison, flattenRows, ownerKey } from '../src/webview/rows';
import { treeKeyAction, type KeyInput, type TreeAction } from '../src/webview/treeKeys';

const graph: RowGraph = { inputLanes: [], outputLanes: [], node: 0, nodeColor: GraphColor.foreground1, nodeKind: 'node', curves: [] };
const commit = (n: number): CommitRow => ({ hash: String(n).repeat(40), subject: String(n), graph, refs: [], author: 'Ada', authorDate: 0 });
const [first, second] = [commit(1), commit(2)];
const a: FileChange = { status: 'M', path: 'a.txt' };
const b: FileChange = { status: 'A', path: 'b.txt' };
const outgoing: ChangesRow = { direction: 'outgoing', ref: 'main', graph };

// Rows: 0 outgoing, 1 first (expanded), 2 a.txt, 3 b.txt, 4 second (collapsed).
const expanded = new Set([first.hash]);
const rows = flattenRows([outgoing, first, second], expanded, new Map([[first.hash, [a, b]]]), 'list', true);
// Expanded, files not yet arrived: 0 first, 1 second.
const loading = flattenRows([first, second], expanded, new Map(), 'list', true);
// Tree layout: 0 first, 1 src/, 2 src/c.txt, 3 src/d.txt, 4 e.txt, 5 second.
const nested = (path: string): FileChange => ({ status: 'M', path });
const tree = flattenRows([first, second], expanded, new Map([[first.hash, [nested('src/c.txt'), nested('src/d.txt'), nested('e.txt')]]]), 'tree', true);

const key = (name: string, modifiers: Partial<Omit<KeyInput, 'key'>> = {}): KeyInput => ({
  key: name,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...modifiers,
});

describe('treeKeyAction', () => {
  it.each<[string, KeyInput, number, TreeAction | undefined, typeof rows?]>([
    ['↓ focuses the next row', key('ArrowDown'), 2, { kind: 'focus', index: 3 }],
    ['↓ stays on the last row', key('ArrowDown'), 4, undefined],
    ['↑ focuses the previous row', key('ArrowUp'), 3, { kind: 'focus', index: 2 }],
    ['↑ stays on the first row', key('ArrowUp'), 0, undefined],
    ['↓ without a focused row focuses the first', key('ArrowDown'), -1, { kind: 'focus', index: 0 }],
    ['↑ without a focused row focuses the first', key('ArrowUp'), -1, { kind: 'focus', index: 0 }],
    ['→ expands a collapsed commit', key('ArrowRight'), 4, { kind: 'toggle', key: second.hash }],
    ['→ on an expanded commit focuses its first file', key('ArrowRight'), 1, { kind: 'focus', index: 2 }],
    ['→ on an expanded commit whose files are loading does nothing', key('ArrowRight'), 0, undefined, loading],
    ['→ on a file does nothing', key('ArrowRight'), 2, undefined],
    ['→ expands a collapsed changes row', key('ArrowRight'), 0, { kind: 'toggle', key: 'outgoing' }],
    ['← collapses an expanded commit', key('ArrowLeft'), 1, { kind: 'toggle', key: first.hash }],
    ['← on a collapsed commit does nothing', key('ArrowLeft'), 4, undefined],
    ['← on a file focuses its commit', key('ArrowLeft'), 3, { kind: 'focus', index: 1 }],
    ['← on a changes row does nothing', key('ArrowLeft'), 0, undefined],
    ['← collapses an expanded commit whose files are loading', key('ArrowLeft'), 0, { kind: 'toggle', key: first.hash }, loading],
    ['Enter on a commit toggles it', key('Enter'), 4, { kind: 'toggle', key: second.hash }],
    ['Space on a commit toggles it', key(' '), 1, { kind: 'toggle', key: first.hash }],
    ['Enter on a file opens its diff pinned', key('Enter'), 3, { kind: 'open', owner: { hash: first.hash }, path: 'b.txt', preview: false }],
    ['Space on a file opens its diff as preview', key(' '), 2, { kind: 'open', owner: { hash: first.hash }, path: 'a.txt', preview: true }],
    ['Enter on a changes row toggles it', key('Enter'), 0, { kind: 'toggle', key: 'outgoing' }],
    ['F7 on a commit starts its review', key('F7'), 4, { kind: 'review', owner: { hash: second.hash } }],
    ['F7 on a file starts the review there', key('F7'), 3, { kind: 'review', owner: { hash: first.hash }, path: 'b.txt' }],
    ['F7 on a changes row starts its review', key('F7'), 0, { kind: 'review', owner: { direction: 'outgoing' } }],
    ['Shift+F7 does nothing', key('F7', { shiftKey: true }), 3, undefined],
    ['Ctrl+↓ does nothing', key('ArrowDown', { ctrlKey: true }), 2, undefined],
    ['Alt+Enter does nothing', key('Enter', { altKey: true }), 2, undefined],
    ['Meta+→ does nothing', key('ArrowRight', { metaKey: true }), 4, undefined],
    ['Enter without a focused row does nothing', key('Enter'), -1, undefined],
    ['Ctrl+Enter on a commit shows it in the graph', key('Enter', { ctrlKey: true }), 4, { kind: 'showInGraph', hash: second.hash }],
    ['Cmd+Enter on a commit shows it in the graph', key('Enter', { metaKey: true }), 1, { kind: 'showInGraph', hash: first.hash }],
    ['Ctrl+Shift+Enter does nothing', key('Enter', { ctrlKey: true, shiftKey: true }), 4, undefined],
    ['Ctrl+Enter on a file does nothing', key('Enter', { ctrlKey: true }), 2, undefined],
    ['other keys do nothing', key('a'), 2, undefined],
    ['→ on an expanded commit focuses its first tree row', key('ArrowRight'), 0, { kind: 'focus', index: 1 }, tree],
    ['→ on a folder focuses its first child', key('ArrowRight'), 1, { kind: 'focus', index: 2 }, tree],
    ['← on a file in a folder focuses the folder', key('ArrowLeft'), 3, { kind: 'focus', index: 1 }, tree],
    ['← on a folder focuses its commit', key('ArrowLeft'), 1, { kind: 'focus', index: 0 }, tree],
    ['← on a file after a folder focuses its commit', key('ArrowLeft'), 4, { kind: 'focus', index: 0 }, tree],
    ['Enter on a folder does nothing', key('Enter'), 1, undefined, tree],
    ['F7 on a folder does nothing', key('F7'), 1, undefined, tree],
  ])('%s', (_, input, focused, expected, list = rows) => {
    expect(treeKeyAction(input, list, focused, expanded)).toEqual(expected);
  });

  // Rows: 0 outgoing (expanded), 1 a.txt, 2 first.
  const ranged = flattenRows([outgoing, first], new Set(['outgoing']), new Map([['outgoing', [a]]]), 'list', true);
  it.each<[string, KeyInput, number, TreeAction | undefined]>([
    ['← collapses an expanded changes row', key('ArrowLeft'), 0, { kind: 'toggle', key: 'outgoing' }],
    ['→ on an expanded changes row focuses its first file', key('ArrowRight'), 0, { kind: 'focus', index: 1 }],
    ['← on a file of a changes row focuses the row', key('ArrowLeft'), 1, { kind: 'focus', index: 0 }],
    ['Enter on a file of a changes row opens its diff', key('Enter'), 1, { kind: 'open', owner: { direction: 'outgoing' }, path: 'a.txt', preview: false }],
    ['F7 on a file of a changes row starts the review there', key('F7'), 1, { kind: 'review', owner: { direction: 'outgoing' }, path: 'a.txt' }],
  ])('%s', (_, input, focused, expected) => {
    expect(treeKeyAction(input, ranged, focused, new Set(['outgoing']))).toEqual(expected);
  });

  const comparison = { left: first.hash, leftSubject: '1' };
  it.each<[string, KeyInput, number, ReadonlySet<string>, TreeAction | undefined]>([
    ['Delete on the Comparison row closes it', key('Delete'), 0, new Set(), { kind: 'closeComparison' }],
    ['Delete on a file of the Comparison does nothing', key('Delete'), 1, new Set([ownerKey(comparison)]), undefined],
    ['F7 on a file of the Comparison starts the review there', key('F7'), 1, new Set([ownerKey(comparison)]), { kind: 'review', owner: { left: first.hash }, path: 'a.txt' }],
  ])('%s', (_, input, focused, open, expected) => {
    const listed = flattenComparison(comparison, open, new Map([[ownerKey(comparison), [a]]]), 'list', true);
    expect(treeKeyAction(input, listed, focused, open)).toEqual(expected);
  });

  it('does nothing in an empty list', () => {
    expect(treeKeyAction(key('ArrowUp'), [], -1, expanded)).toBeUndefined();
  });
});
