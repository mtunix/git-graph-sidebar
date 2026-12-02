import { describe, expect, it } from 'vitest';
import type { FileChange } from '../src/protocol';
import { fileTree } from '../src/webview/fileTree';

const modified = (path: string): FileChange => ({ status: 'M', path });

/** Folders as `path/ (name) @depth`, files as `path @depth`. */
function outline(files: readonly FileChange[], compact: boolean): string[] {
  return fileTree(files, compact).map((entry) =>
    entry.kind === 'folder' ? `${entry.path}/ (${entry.name}) @${String(entry.depth)}` : `${entry.file.path} @${String(entry.depth)}`,
  );
}

describe('fileTree', () => {
  it.each([
    {
      name: 'keeps files of the repository root at the top level',
      paths: ['a.txt', 'b.txt'],
      expected: ['a.txt @0', 'b.txt @0'],
    },
    {
      name: 'puts a folder above its files, one level deeper, in list order',
      paths: ['a.txt', 'src/b.ts', 'src/c.ts', 'z.txt'],
      expected: ['a.txt @0', 'src/ (src) @0', 'src/b.ts @1', 'src/c.ts @1', 'z.txt @0'],
    },
    {
      name: 'compacts a chain of single-child folders into one row',
      paths: ['src/core/x.ts', 'src/core/y.ts'],
      expected: ['src/core/ (src/core) @0', 'src/core/x.ts @1', 'src/core/y.ts @1'],
    },
    {
      name: 'compacts a chain down to a folder with two subfolders',
      paths: ['a/b/c/x.ts', 'a/b/d/y.ts'],
      expected: ['a/b/ (a/b) @0', 'a/b/c/ (c) @1', 'a/b/c/x.ts @2', 'a/b/d/ (d) @1', 'a/b/d/y.ts @2'],
    },
    {
      name: 'keeps a folder that also holds files apart from its subfolder',
      paths: ['src/a.ts', 'src/core/x.ts'],
      expected: ['src/ (src) @0', 'src/a.ts @1', 'src/core/ (core) @1', 'src/core/x.ts @2'],
    },
    {
      name: 'compacts below a folder that is not compacted',
      paths: ['src/a.ts', 'src/web/view/v.ts'],
      expected: ['src/ (src) @0', 'src/a.ts @1', 'src/web/view/ (web/view) @1', 'src/web/view/v.ts @2'],
    },
    {
      name: 'never compacts a folder into its only file',
      paths: ['docs/readme.md'],
      expected: ['docs/ (docs) @0', 'docs/readme.md @1'],
    },
    {
      name: 'keeps a file and a folder of the same name apart',
      paths: ['x', 'x/y'],
      expected: ['x @0', 'x/ (x) @0', 'x/y @1'],
    },
  ])('$name', ({ paths, expected }) => {
    expect(outline(paths.map(modified), true)).toEqual(expected);
  });

  it('keeps every folder its own row when not compacting', () => {
    expect(outline(['src/core/x.ts', 'src/core/y.ts'].map(modified), false)).toEqual([
      'src/ (src) @0',
      'src/core/ (core) @1',
      'src/core/x.ts @2',
      'src/core/y.ts @2',
    ]);
  });
});
