import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blameLine, type BlamedLine } from '../src/core/blame';
import { FixtureRepo, TEN_LINES } from './fixture';

describe('blameLine', () => {
  let repo: FixtureRepo;

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });

  afterEach(async () => {
    await repo.dispose();
  });

  async function blame(path: string, line: number, contents?: string): Promise<BlamedLine> {
    const text = contents ?? (await readFile(join(repo.path, path), 'utf8'));
    return blameLine('git', repo.path, path, line, text, new AbortController().signal);
  }

  it('finds the commit that last changed the line', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    const edit = await repo.commit('edit', { files: { 'a.txt': TEN_LINES.replace('l3', 'L3') } });

    expect(await blame('a.txt', 3)).toEqual({ commit: edit, path: 'a.txt' });
  });

  it('blames the given contents, so unsaved lines above shift the line', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });
    const edit = await repo.commit('edit', { files: { 'a.txt': TEN_LINES.replace('l3', 'L3') } });

    expect(await blame('a.txt', 5, `new 1\nnew 2\n${TEN_LINES.replace('l3', 'L3')}`)).toEqual({ commit: edit, path: 'a.txt' });
  });

  it('reports an unsaved line as uncommitted', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });

    expect(await blame('a.txt', 2, TEN_LINES.replace('l2', 'unsaved'))).toBe('uncommitted');
  });

  it('reports a line of an untracked file as uncommitted', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });

    expect(await blame('new.txt', 1, 'new\n')).toBe('uncommitted');
  });

  it('reports the empty line after the last newline as uncommitted', async () => {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES } });

    expect(await blame('a.txt', 11)).toBe('uncommitted');
  });

  it("names the file by its path at the commit, before a later rename", async () => {
    const add = await repo.commit('add', { files: { 'old.txt': TEN_LINES } });
    await repo.commit('rename', { renames: { 'old.txt': 'new.txt' } });

    expect(await blame('new.txt', 1)).toEqual({ commit: add, path: 'old.txt' });
  });

  it('decodes a path git quotes', async () => {
    const path = 'dir/a "b"\tü.txt';
    const add = await repo.commit('add', { files: { [path]: TEN_LINES } });

    expect(await blame(path, 1)).toEqual({ commit: add, path });
  });
});
