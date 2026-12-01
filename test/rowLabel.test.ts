import { describe, expect, it } from 'vitest';
import { GraphColor, type CommitRow, type FileChange, type RowGraph } from '../src/protocol';
import { rowLabel } from '../src/webview/rowLabel';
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
};
const date = (ms: number): string => `${String(ms)} ms`;
const file = (change: FileChange): ViewRow => ({ kind: 'file', commit, file: change, position: 1, setSize: 1 });

describe('rowLabel', () => {
  it.each<[string, ViewRow<ListedCommit>, string]>([
    ['a commit by subject, author, date and every ref', { kind: 'commit', commit, position: 1 }, 'Fix the parser, Ada Lovelace, 1000 ms, main, origin/old'],
    ['a commit without refs', { kind: 'commit', commit: { ...commit, refs: [] }, position: 1 }, 'Fix the parser, Ada Lovelace, 1000 ms'],
    [
      'a search result, which lists no refs',
      { kind: 'commit', commit: { hash: commit.hash, subject: 'Fix the parser', author: 'Ada Lovelace', authorDate: 1000 }, position: 1 },
      'Fix the parser, Ada Lovelace, 1000 ms',
    ],
    ['incoming changes by their ref', { kind: 'changes', changes: { direction: 'incoming', ref: 'origin/main', graph }, position: 1 }, 'Incoming Changes, origin/main'],
    ['outgoing changes by their ref', { kind: 'changes', changes: { direction: 'outgoing', ref: 'main', graph }, position: 1 }, 'Outgoing Changes, main'],
    ['an added file', file({ status: 'A', path: 'src/a.ts' }), 'src/a.ts, Added'],
    ['a modified file', file({ status: 'M', path: 'src/a.ts' }), 'src/a.ts, Modified'],
    ['a deleted file', file({ status: 'D', path: 'src/a.ts' }), 'src/a.ts, Deleted'],
    ['a folder by its path', { kind: 'folder', commit, path: 'src/core', name: 'core', depth: 1, position: 1, setSize: 1 }, 'src/core'],
    ['a renamed file with its old path', file({ status: 'R', path: 'src/b.ts', oldPath: 'src/a.ts' }), 'src/b.ts, Renamed from src/a.ts'],
  ])('names %s', (_, row, expected) => {
    expect(rowLabel(row, strings, date)).toBe(expected);
  });
});
