import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FixtureRepo } from './fixture';

describe('FixtureRepo', () => {
  let repo: FixtureRepo;
  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    await repo.dispose();
  });

  it('stamps commits with the default author and minute-spaced dates from 2024-01-01', async () => {
    await repo.commit('first');
    await repo.commit('second', { committer: { name: 'Bob', email: 'bob@example.com' } });

    expect(await repo.git('log', '--format=%an <%ae> %aI | %cn %cI | %s')).toBe(
      [
        'Ada Lovelace <ada@example.com> 2024-01-01T00:01:00Z | Bob 2024-01-01T00:01:00Z | second',
        'Ada Lovelace <ada@example.com> 2024-01-01T00:00:00Z | Ada Lovelace 2024-01-01T00:00:00Z | first',
      ].join('\n'),
    );
  });

  it('adds, modifies, deletes and renames files in one commit', async () => {
    await repo.commit('base', { files: { 'keep.txt': 'a\n', 'gone.txt': 'b\n', 'old.txt': 'moved content\n' } });
    const hash = await repo.commit('change', {
      files: { 'keep.txt': 'a2\n', 'gone.txt': null, 'dir/new.txt': 'c\n' },
      renames: { 'old.txt': 'dir/renamed.txt' },
    });

    expect(await repo.git('show', '--format=', '--name-status', '--find-renames', hash)).toBe(
      ['A\tdir/new.txt', 'R100\told.txt\tdir/renamed.txt', 'D\tgone.txt', 'M\tkeep.txt'].join('\n'),
    );
  });

  it('stores the body below the subject', async () => {
    await repo.commit('subject', { body: 'line one\nline two' });

    expect(await repo.git('log', '-1', '--format=%B')).toBe('subject\n\nline one\nline two');
  });

  it('creates an octopus merge commit whose parents are HEAD and every merged branch', async () => {
    const base = await repo.commit('base');
    await repo.branch('a');
    await repo.branch('b');
    await repo.checkout('a');
    const a = await repo.commit('on a', { files: { 'a.txt': 'a\n' } });
    await repo.checkout('b');
    const b = await repo.commit('on b', { files: { 'b.txt': 'b\n' } });
    await repo.checkout('main');
    const merge = await repo.merge('merge a and b', 'a', 'b');

    expect(await repo.git('rev-list', '--parents', '-1', merge)).toBe([merge, base, a, b].join(' '));
  });

  it('creates lightweight and annotated tags', async () => {
    await repo.commit('tagged');
    await repo.tag('light');
    await repo.tag('annotated', { message: 'release' });

    expect(await repo.git('for-each-ref', '--format=%(refname:short) %(objecttype)', 'refs/tags')).toBe(
      ['annotated tag', 'light commit'].join('\n'),
    );
  });

  it('hides a commit from git log, which prints the commits above it, until restored', async () => {
    await repo.commit('first');
    const second = await repo.commit('second');
    await repo.commit('third');

    const restore = await repo.hideCommit(second);
    const hidden = repo.git('log', '--format=%s');
    await expect(hidden).rejects.toThrow(second);
    await expect(hidden).rejects.toHaveProperty('stdout', 'third\n');
    await restore();

    expect(await repo.git('log', '--format=%s')).toBe('third\nsecond\nfirst');
  });

  it('pushes to a bare remote and sets the upstream', async () => {
    const hash = await repo.commit('pushed');
    await repo.addRemote('origin');
    await repo.push('origin', 'main', { setUpstream: true });

    expect(await repo.git('rev-parse', '--abbrev-ref', 'main@{upstream}')).toBe('origin/main');
    expect(await repo.git('rev-parse', 'origin/main')).toBe(hash);
  });
});
