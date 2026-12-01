import { describe, expect, it } from 'vitest';
import { GraphColor, type ChangesRow, type CommitRow, type FileChange, type RowGraph } from '../src/protocol';
import { flattenResults, flattenRows, rowKey } from '../src/webview/rows';

const graph: RowGraph = { inputLanes: [], outputLanes: [], node: 0, nodeColor: GraphColor.foreground1, nodeKind: 'node', curves: [] };
const first: CommitRow = { hash: '1'.repeat(40), subject: 'first', graph, refs: [], author: 'Ada Lovelace', authorDate: 0 };
const second: CommitRow = { hash: '2'.repeat(40), subject: 'second', graph, refs: [], author: 'Ada Lovelace', authorDate: 0 };
const added: FileChange = { status: 'A', path: 'a.txt' };
const deleted: FileChange = { status: 'D', path: 'b.txt' };
const outgoing: ChangesRow = { direction: 'outgoing', ref: 'main', graph };

describe('flattenRows', () => {
  it('puts the files of an expanded commit right below it, in list order', () => {
    expect(flattenRows([first, second], new Set([first.hash]), new Map([[first.hash, [added, deleted]]]), 'list')).toEqual([
      { kind: 'commit', commit: first },
      { kind: 'file', commit: first, file: added },
      { kind: 'file', commit: first, file: deleted },
      { kind: 'commit', commit: second },
    ]);
  });

  it('nests the files of an expanded commit under their folders in tree layout', () => {
    const nested: FileChange = { status: 'M', path: 'src/c.txt' };
    expect(flattenRows([first, second], new Set([first.hash]), new Map([[first.hash, [added, nested]]]), 'tree')).toEqual([
      { kind: 'commit', commit: first },
      { kind: 'file', commit: first, file: added, depth: 0 },
      { kind: 'folder', commit: first, path: 'src', name: 'src', depth: 0 },
      { kind: 'file', commit: first, file: nested, depth: 1 },
      { kind: 'commit', commit: second },
    ]);
  });

  it('shows no files for a collapsed commit whose files are loaded', () => {
    expect(flattenRows([first], new Set(), new Map([[first.hash, [added]]]), 'list')).toEqual([{ kind: 'commit', commit: first }]);
  });

  it('shows an expanded commit without files until they arrive', () => {
    expect(flattenRows([first], new Set([first.hash]), new Map(), 'list')).toEqual([{ kind: 'commit', commit: first }]);
  });

  it('lists a changes row as it is, between commits', () => {
    expect(flattenRows([outgoing, first], new Set([first.hash]), new Map([[first.hash, [added]]]), 'list')).toEqual([
      { kind: 'changes', changes: outgoing },
      { kind: 'commit', commit: first },
      { kind: 'file', commit: first, file: added },
    ]);
  });
});

describe('rowKey', () => {
  it('keeps a folder and a file of the same path apart', () => {
    const file: FileChange = { status: 'D', path: 'x' };
    expect(rowKey({ kind: 'folder', commit: first, path: 'x', name: 'x', depth: 0 })).not.toBe(rowKey({ kind: 'file', commit: first, file }));
  });
});

describe('flattenResults', () => {
  it('puts the files of an expanded search result right below it', () => {
    const result = { hash: first.hash, subject: 'first', author: 'Ada Lovelace', authorDate: 0 };
    expect(flattenResults([result], new Set([first.hash]), new Map([[first.hash, [added]]]), 'list')).toEqual([
      { kind: 'commit', commit: result },
      { kind: 'file', commit: result, file: added },
    ]);
  });
});
