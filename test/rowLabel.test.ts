import { describe, expect, it } from 'vitest';
import { GraphColor, type CommitRow, type FileChange, type RowGraph } from '../src/protocol';
import { comparisonTitle, parentLabels, rowLabel } from '../src/webview/rowLabel';
import type { ListedCommit, ViewRow } from '../src/webview/rows';

const graph: RowGraph = { inputLanes: [], outputLanes: [], node: 0, nodeColor: GraphColor.foreground1, nodeKind: 'node', curves: [] };
const commit: CommitRow = {
  hash: '1'.repeat(40),
  subject: 'Fix the parser',
  graph,
  refs: [
    { id: 'refs/heads/main', name: 'main', kind: 'head', color: GraphColor.historyItemRef },
    { id: 'refs/remotes/origin/old', name: 'origin/old', kind: 'remote' },
  ],
  author: 'Ada Lovelace',
  authorDate: 1000,
};
const strings = {
  incomingChanges: 'Incoming Changes',
  outgoingChanges: 'Outgoing Changes',
  added: 'Added',
  modified: 'Modified',
  deleted: 'Deleted',
  renamedFrom: 'Renamed from {0}',
  comparison: 'Comparison',
  workingTree: 'Working Tree',
  selectedForCompare: 'selected for compare',
};
const date = (ms: number): string => `${String(ms)} ms`;
const file = (change: FileChange): ViewRow => ({ kind: 'file', owner: commit, file: change, position: 1, setSize: 1 });

describe('rowLabel', () => {
  it.each<[string, ViewRow<ListedCommit>, string]>([
    ['a commit by subject, author, date and every ref', { kind: 'commit', commit, position: 1 }, 'Fix the parser, Ada Lovelace, 1000 ms, main, origin/old'],
    ['a commit without refs', { kind: 'commit', commit: { ...commit, refs: [] }, position: 1 }, 'Fix the parser, Ada Lovelace, 1000 ms'],
    ['incoming changes by their ref', { kind: 'changes', changes: { direction: 'incoming', ref: 'origin/main', graph }, position: 1 }, 'Incoming Changes, origin/main'],
    ['outgoing changes by their ref', { kind: 'changes', changes: { direction: 'outgoing', ref: 'main', graph }, position: 1 }, 'Outgoing Changes, main'],
    ['an added file', file({ status: 'A', path: 'src/a.ts' }), 'src/a.ts, Added'],
    ['a modified file', file({ status: 'M', path: 'src/a.ts' }), 'src/a.ts, Modified'],
    ['a deleted file', file({ status: 'D', path: 'src/a.ts' }), 'src/a.ts, Deleted'],
    ['a folder by its path', { kind: 'folder', owner: commit, path: 'src/core', name: 'core', depth: 1, position: 1, setSize: 1 }, 'src/core'],
    ['a renamed file with its old path', file({ status: 'R', path: 'src/b.ts', oldPath: 'src/a.ts' }), 'src/b.ts, Renamed from src/a.ts'],
    [
      'a Comparison by both sides',
      { kind: 'comparison', comparison: { left: '1'.repeat(40), right: '2'.repeat(40), leftSubject: 'Old', rightSubject: 'New' }, position: 1 },
      'Comparison, 1111111 Old, 2222222 New',
    ],
    ['a Comparison with the working tree', { kind: 'comparison', comparison: { left: '1'.repeat(40), leftSubject: 'Old' }, position: 1 }, 'Comparison, 1111111 Old, Working Tree'],
  ])('names %s', (_, row, expected) => {
    expect(rowLabel(row, strings, date, undefined)).toBe(expected);
  });

  it('names the commit selected for compare as such, and no other', () => {
    expect(rowLabel({ kind: 'commit', commit: { ...commit, refs: [] }, position: 1 }, strings, date, commit.hash)).toBe(
      'Fix the parser, Ada Lovelace, 1000 ms, selected for compare',
    );
    expect(rowLabel({ kind: 'commit', commit: { ...commit, refs: [] }, position: 1 }, strings, date, '2'.repeat(40))).toBe('Fix the parser, Ada Lovelace, 1000 ms');
  });
});

describe('parentLabels', () => {
  it('numbers the parents from 1 and names each by its short hash', () => {
    expect(parentLabels(['a'.repeat(40), 'b'.repeat(40)], { parentOption: 'Parent {0} ({1})' })).toEqual(['Parent 1 (aaaaaaa)', 'Parent 2 (bbbbbbb)']);
  });
});

describe('comparisonTitle', () => {
  it.each([
    ['two commits by short hash', { left: '1'.repeat(40), right: '2'.repeat(40), leftSubject: '', rightSubject: '' }, '1111111 ↔ 2222222'],
    ['a commit and the working tree', { left: '1'.repeat(40), leftSubject: '' }, '1111111 ↔ Working Tree'],
  ])('names %s', (_, row, expected) => {
    expect(comparisonTitle(row, { workingTree: 'Working Tree' })).toBe(expected);
  });
});
