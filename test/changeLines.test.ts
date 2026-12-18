import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readChangeLines } from '../src/core/changeLines';
import { readCommitFiles } from '../src/core/commitFiles';
import { FixtureRepo, TEN_LINES } from './fixture';


describe('readChangeLines', () => {
  let repo: FixtureRepo;
  const abort = new AbortController();

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    await repo.dispose();
  });

  async function changeLines(hash: string, path: string): Promise<readonly number[]> {
    const comparison = await readCommitFiles('git', repo.path, hash, undefined, abort.signal);
    const file = comparison.files.find((f) => f.path === path);
    if (file === undefined) {
      throw new Error(`${path} not changed`);
    }
    return readChangeLines('git', repo.path, comparison, file, abort.signal);
  }

  it('starts each change of a modified file at its first modified-side line', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    const hash = await repo.commit('edit', { files: { 'a.txt': 'l1\nL2\nl3\nl4\nl5\nl6\nnew\nl7\nl8\nl9\nL10\n' } });

    expect(await changeLines(hash, 'a.txt')).toEqual([2, 7, 11]);
  });

  it('anchors a deletion at the modified-side line that follows it', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    const hash = await repo.commit('delete', { files: { 'a.txt': 'l3\nl4\nl6\nl7\nl8\nl9\nl10\n' } });

    expect(await changeLines(hash, 'a.txt')).toEqual([1, 3]);
  });

  it('diffs a rename from its old path', async () => {
    await repo.commit('add', { files: { 'old.txt': TEN_LINES } });
    const hash = await repo.commit('move', { renames: { 'old.txt': 'new.txt' }, files: { 'new.txt': TEN_LINES.replace('l5', 'L5') } });

    expect(await changeLines(hash, 'new.txt')).toEqual([5]);
  });

  it.each([
    ['an empty added file', { 'b.txt': '' }, 'b.txt'],
    ['a deleted file', { 'a.txt': null }, 'a.txt'],
  ])('makes %s one change at line 1', async (_, files, path) => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    const hash = await repo.commit('change', { files });

    expect(await changeLines(hash, path)).toEqual([1]);
  });

  it('starts each change of a working-tree file against a commit', async () => {
    const hash = await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    await writeFile(join(repo.path, 'a.txt'), TEN_LINES.replace('l4', 'L4').replace('l9', 'L9'));

    expect(await readChangeLines('git', repo.path, { base: hash, direction: 'comparison' }, { status: 'M', path: 'a.txt' }, abort.signal)).toEqual([4, 9]);
  });
});
