import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fromRevisionUri, readRevision, REVISION_SCHEME, toRevisionUri, type RevisionFile } from '../src/core/revision';
import { FixtureRepo } from './fixture';

const HASH = 'a'.repeat(40);

describe('revision URI', () => {
  it.each<[string, RevisionFile]>([
    ['a file at a revision', { repositoryRoot: '/repo', revision: HASH, path: 'src/a.ts' }],
    ['the empty side', { repositoryRoot: '/repo', path: 'src/a.ts' }],
    ['the empty side of a deleted file', { repositoryRoot: '/repo', path: 'src/a.ts', commit: HASH }],
    ['a side of a range', { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', direction: 'outgoing', base: 'c'.repeat(40) }],
    ['the empty side of a file a range deletes', { repositoryRoot: '/repo', path: 'a.ts', commit: HASH, direction: 'incoming', base: 'c'.repeat(40) }],
    ['the right side of a Comparison', { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', direction: 'comparison', base: 'c'.repeat(40) }],
    [
      'the left side of a Comparison with the working tree',
      { repositoryRoot: '/repo', revision: HASH, path: 'a.ts', direction: 'comparison', base: HASH, workingTree: true },
    ],
    ['a SHA-256 revision', { repositoryRoot: '/repo', revision: 'b'.repeat(64), path: 'a.ts' }],
    ['URI delimiters in root and path', { repositoryRoot: 'C:\\my repo&x=1', revision: HASH, path: 'dir #1/a?b%20=c.ts' }],
  ])('round-trips %s', (_, file) => {
    expect(fromRevisionUri(toRevisionUri(file))).toEqual(file);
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
    ['a base that is not an object name', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&revision=${HASH}&direction=incoming&base=HEAD` }],
    ['an unknown working tree flag', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&base=${HASH}&direction=comparison&workingTree=yes` }],
    ['an unknown direction', { scheme: REVISION_SCHEME, path: '/a.ts', query: `repository=%2Frepo&revision=${HASH}&direction=sideways` }],
    ['no repository', { scheme: REVISION_SCHEME, path: '/a.ts', query: `revision=${HASH}` }],
    ['no file path', { scheme: REVISION_SCHEME, path: '/', query: 'repository=%2Frepo' }],
  ])('rejects %s', (_, uri) => {
    expect(fromRevisionUri(uri)).toBeUndefined();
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
