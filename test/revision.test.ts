import { posix, win32 } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fromRevisionUri, readRevision, repositoryPath, REVISION_SCHEME, toRevisionUri, type RevisionFile } from '../src/core/revision';
import { FixtureRepo } from './fixture';

const HASH = 'a'.repeat(40);

describe('revision URI', () => {
  it.each<[string, RevisionFile]>([
    ['a file at a revision', { repositoryRoot: '/repo', revision: HASH, path: 'src/a.ts' }],
    ['the empty side', { repositoryRoot: '/repo', path: 'src/a.ts' }],
    ['the empty side of a deleted file', { repositoryRoot: '/repo', path: 'src/a.ts', commit: HASH }],
    ['a side of a range', { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', range: 'outgoing', base: 'c'.repeat(40) }],
    ['the empty side of a file a range deletes', { repositoryRoot: '/repo', path: 'a.ts', commit: HASH, range: 'incoming', base: 'c'.repeat(40) }],
    ['the right side of a Comparison', { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', range: 'comparison', base: 'c'.repeat(40) }],
    [
      'the left side of a Comparison with the working tree',
      { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', range: 'comparison', base: HASH, workingTree: true },
    ],
    ['a SHA-256 revision', { repositoryRoot: '/repo', revision: 'b'.repeat(64), path: 'a.ts' }],
    ['URI delimiters in root and path', { repositoryRoot: 'C:\\my repo&x=1', revision: HASH, path: 'dir #1/a?b%20=c.ts' }],
  ])('round-trips %s', (_, file) => {
    expect(fromRevisionUri(toRevisionUri(file))).toEqual(file);
  });

  it('reads the range of a diff tab restored from 0.0.x, named direction', () => {
    const query = `repository=%2Frepo&revision=${HASH}&direction=outgoing&base=${'c'.repeat(40)}`;
    expect(fromRevisionUri({ scheme: REVISION_SCHEME, path: '/a.ts', query })).toEqual({
      repositoryRoot: '/repo',
      revision: HASH,
      path: 'a.ts',
      range: 'outgoing',
      base: 'c'.repeat(40),
    });
  });

  it('keeps the file path as the URI path, so the editor picks the language from it', () => {
    expect(toRevisionUri({ repositoryRoot: '/repo', revision: HASH, path: 'src/a.ts' })).toMatchObject({
      scheme: REVISION_SCHEME,
      path: '/src/a.ts',
    });
  });

  it.each([
    ['another scheme', { scheme: 'file', path: '/a.ts', query: 'repository=%2Frepo' }],
    ['a revision that is not an object name', { scheme: REVISION_SCHEME, path: '/a.ts', query: 'repository=%2Frepo&revision=--output%3Dx' }],
    ['a commit that is not an object name', { scheme: REVISION_SCHEME, path: '/a.ts', query: 'repository=%2Frepo&commit=HEAD' }],
    ['a base that is not an object name', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&revision=${HASH}&range=incoming&base=HEAD` }],
    ['an unknown working tree flag', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&base=${HASH}&range=comparison&workingTree=yes` }],
    ['an unknown range', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&revision=${HASH}&range=sideways` }],
    ['no repository', { scheme: REVISION_SCHEME, path: '/a.ts', query: `revision=${HASH}` }],
    ['no file path', { scheme: REVISION_SCHEME, path: '/', query: 'repository=%2Frepo' }],
  ])('rejects %s', (_, uri) => {
    expect(fromRevisionUri(uri)).toBeUndefined();
  });
});

describe('repositoryPath', () => {
  it.each<[string, typeof posix, string, string, string | undefined]>([
    ['a file in a folder, /-separated', posix, '/repo', '/repo/src/a.ts', 'src/a.ts'],
    ['the root itself', posix, '/repo', '/repo', undefined],
    ['a file beside the root', posix, '/repo', '/repo2/a.ts', undefined],
    ['the parent of the root', posix, '/repo/sub', '/repo', undefined],
    ['a name starting with ..', posix, '/repo', '/repo/..a.ts', '..a.ts'],
    ['a backslash in a name', posix, '/repo', '/repo/a\\b.ts', 'a\\b.ts'],
    ['a Windows file in a folder, /-separated', win32, 'C:\\repo', 'C:\\repo\\src\\a.ts', 'src/a.ts'],
    ['a Windows drive letter in another case', win32, 'C:\\repo', 'c:\\repo\\a.ts', 'a.ts'],
    ['a file on another drive', win32, 'C:\\repo', 'D:\\repo\\a.ts', undefined],
    ['a file in a UNC share', win32, '\\\\server\\share\\repo', '\\\\server\\share\\repo\\src\\a.ts', 'src/a.ts'],
    ['a file in another UNC share', win32, '\\\\server\\share\\repo', '\\\\server\\other\\repo\\a.ts', undefined],
    ['a Windows file beside the root', win32, 'C:\\repo', 'C:\\other\\a.ts', undefined],
    ['the parent of a Windows root', win32, 'C:\\repo\\sub', 'C:\\repo', undefined],
  ])('%s', (_, path, root, fsPath, expected) => {
    expect(repositoryPath(root, fsPath, path)).toBe(expected);
  });
});

describe('readRevision', () => {
  let repo: FixtureRepo;
  let first: string;
  const abort = new AbortController();

  beforeEach(async () => {
    repo = await FixtureRepo.create();
    first = await repo.commit('first', { files: { 'a.txt': 'old ünïcode\n', 'image.bin': 'PNG\0\x01' } });
    await repo.commit('second', { files: { 'a.txt': 'new\n' } });
  });
  afterEach(async () => {
    await repo.dispose();
  });

  it('reads the file as of the revision', async () => {
    expect(await readRevision('git', { repositoryRoot: repo.path, revision: first, path: 'a.txt' }, abort.signal)).toEqual({
      kind: 'text',
      text: 'old ünïcode\n',
    });
  });

  it('reads the empty side as an empty document', async () => {
    expect(await readRevision('git', { repositoryRoot: repo.path, path: 'a.txt' }, abort.signal)).toEqual({ kind: 'text', text: '' });
  });

  it('reports binary content instead of reading it', async () => {
    expect(await readRevision('git', { repositoryRoot: repo.path, revision: first, path: 'image.bin' }, abort.signal)).toEqual({
      kind: 'binary',
    });
  });
});
