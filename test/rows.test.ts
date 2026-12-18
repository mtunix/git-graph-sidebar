import { describe, expect, it } from 'vitest';
import { GraphColor, type ChangesRow, type CommitRow, type ComparisonRow, type FileChange, type RowGraph } from '../src/protocol';
import { comparedOwner, expandable, filesKey, flattenComparison, flattenResults, flattenRows, listedFiles, ownerKey, rowKey } from '../src/webview/rows';

const graph: RowGraph = { inputLanes: [], outputLanes: [], node: 0, nodeColor: GraphColor.foreground1, nodeKind: 'node', curves: [] };
const first: CommitRow = { hash: '1'.repeat(40), subject: 'first', graph, refs: [], author: 'Ada Lovelace', authorDate: 0 };
const second: CommitRow = { hash: '2'.repeat(40), subject: 'second', graph, refs: [], author: 'Ada Lovelace', authorDate: 0 };
const added: FileChange = { status: 'A', path: 'a.txt' };
const deleted: FileChange = { status: 'D', path: 'b.txt' };
const outgoing: ChangesRow = { direction: 'outgoing', ref: 'main', graph };

describe('flattenRows', () => {
  it('puts the files of an expanded commit right below it, in list order, numbered among themselves', () => {
    expect(flattenRows([first, second], new Set([first.hash]), new Map([[first.hash, [added, deleted]]]), 'list', true)).toEqual([
      { kind: 'commit', commit: first, position: 1 },
      { kind: 'file', owner: first, file: added, position: 1, setSize: 2 },
      { kind: 'file', owner: first, file: deleted, position: 2, setSize: 2 },
      { kind: 'commit', commit: second, position: 2 },
    ]);
  });

  it('nests the files of an expanded commit under their folders in tree layout', () => {
    const nested: FileChange = { status: 'M', path: 'src/c.txt' };
    expect(flattenRows([first, second], new Set([first.hash]), new Map([[first.hash, [added, nested]]]), 'tree', true)).toEqual([
      { kind: 'commit', commit: first, position: 1 },
      { kind: 'file', owner: first, file: added, depth: 0, position: 1, setSize: 2 },
      { kind: 'folder', owner: first, path: 'src', name: 'src', depth: 0, position: 2, setSize: 2 },
      { kind: 'file', owner: first, file: nested, depth: 1, position: 1, setSize: 1 },
      { kind: 'commit', commit: second, position: 2 },
    ]);
  });

  it('numbers tree rows among the siblings in their folder', () => {
    const files = ['a/1', 'a/b/2', 'a/b/3', 'a/4', 'c/5', '6'].map((path): FileChange => ({ status: 'M', path }));
    const rows = flattenRows([first], new Set([first.hash]), new Map([[first.hash, files]]), 'tree', true);
    expect(rows.map((row) => [rowKey(row), row.position, 'setSize' in row ? row.setSize : undefined])).toEqual([
      [first.hash, 1, undefined],
      [`${first.hash}:a/`, 1, 3],
      [`${first.hash}:a/1`, 1, 3],
      [`${first.hash}:a/b/`, 2, 3],
      [`${first.hash}:a/b/2`, 1, 2],
      [`${first.hash}:a/b/3`, 2, 2],
      [`${first.hash}:a/4`, 3, 3],
      [`${first.hash}:c/`, 2, 3],
      [`${first.hash}:c/5`, 1, 1],
      [`${first.hash}:6`, 3, 3],
    ]);
  });

  it('shows no files for a collapsed commit whose files are loaded', () => {
    expect(flattenRows([first], new Set(), new Map([[first.hash, [added]]]), 'list', true)).toEqual([{ kind: 'commit', commit: first, position: 1 }]);
  });

  it('shows an expanded commit without files until they arrive', () => {
    expect(flattenRows([first], new Set([first.hash]), new Map(), 'list', true)).toEqual([{ kind: 'commit', commit: first, position: 1 }]);
  });

  it('lists a changes row as it is, between commits, numbered among them', () => {
    expect(flattenRows([outgoing, first], new Set([first.hash]), new Map([[first.hash, [added]]]), 'list', true)).toEqual([
      { kind: 'changes', changes: outgoing, position: 1 },
      { kind: 'commit', commit: first, position: 2 },
      { kind: 'file', owner: first, file: added, position: 1, setSize: 1 },
    ]);
  });

  it('puts the files of an expanded changes row right below it', () => {
    expect(flattenRows([outgoing, first], new Set(['outgoing']), new Map([['outgoing', [added]]]), 'list', true)).toEqual([
      { kind: 'changes', changes: outgoing, position: 1 },
      { kind: 'file', owner: outgoing, file: added, position: 1, setSize: 1 },
      { kind: 'commit', commit: first, position: 2 },
    ]);
  });
});

describe('rowKey', () => {
  it('keeps a folder and a file of the same path apart', () => {
    const file: FileChange = { status: 'D', path: 'x' };
    expect(rowKey({ kind: 'folder', owner: first, path: 'x', name: 'x', depth: 0, position: 1, setSize: 2 })).not.toBe(
      rowKey({ kind: 'file', owner: first, file, position: 2, setSize: 2 }),
    );
  });
});

describe('flattenResults', () => {
  it('puts the files of an expanded search result right below it', () => {
    const result = { hash: first.hash, subject: 'first', refs: [], author: 'Ada Lovelace', authorDate: 0 };
    expect(flattenResults([result], new Set([first.hash]), new Map([[first.hash, [added]]]), 'list', true)).toEqual([
      { kind: 'commit', commit: result, position: 1 },
      { kind: 'file', owner: result, file: added, position: 1, setSize: 1 },
    ]);
  });
});

describe('flattenComparison', () => {
  const comparison: ComparisonRow = { left: first.hash, right: second.hash, leftSubject: 'first', rightSubject: 'second' };

  it('puts the files of the expanded Comparison right below it', () => {
    const key = ownerKey(comparison);
    expect(flattenComparison(comparison, new Set([key]), new Map([[key, [added]]]), 'list', true)).toEqual([
      { kind: 'comparison', comparison, position: 1 },
      { kind: 'file', owner: comparison, file: added, position: 1, setSize: 1 },
    ]);
  });

  it('expands the Comparison row to its files', () => {
    expect(expandable({ kind: 'comparison', comparison, position: 1 })).toBe(comparison);
  });

  it('keys a Comparison with the working tree apart from one with a commit, and from commits', () => {
    const keys = [ownerKey(comparison), ownerKey({ left: first.hash }), ownerKey({ hash: first.hash })];
    expect(new Set(keys).size).toBe(3);
  });

  it('addresses the Comparison by its sides alone', () => {
    expect(comparedOwner(comparison, new Map())).toEqual({ left: first.hash, right: second.hash });
  });
});

describe('merge parents', () => {
  const parent = 'f'.repeat(40);
  const chosen = new Map([[first.hash, parent]]);

  it('compares a commit with its chosen parent, others with their first, a range with its merge base', () => {
    expect([first, second, outgoing].map((owner) => comparedOwner(owner, chosen))).toEqual([{ hash: first.hash, parent }, { hash: second.hash }, { direction: 'outgoing' }]);
  });

  it("keys a merge's file lists apart per parent", () => {
    expect(filesKey({ hash: first.hash, parent })).not.toBe(filesKey({ hash: first.hash }));
  });

  it("lists each expanded row's files against its chosen parent, by the row's key", () => {
    const files = new Map([
      [filesKey({ hash: first.hash }), [added]],
      [filesKey({ hash: first.hash, parent }), [deleted]],
      [filesKey({ hash: second.hash }), [added]],
      [filesKey({ direction: 'outgoing' }), [deleted]],
    ]);

    expect(listedFiles(new Set([first.hash, 'outgoing']), files, chosen)).toEqual(
      new Map([
        [first.hash, [deleted]],
        ['outgoing', [deleted]],
      ]),
    );
  });
});
