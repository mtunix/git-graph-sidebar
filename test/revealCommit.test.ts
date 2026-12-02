import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GraphSession } from '../src/core/graphSession';
import { PROTOCOL_VERSION, type HostMessage, type RefFilter, type SearchMessage } from '../src/protocol';
import { FixtureRepo } from './fixture';
import { startSession } from './session';

describe('GraphSession revealCommit', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });

  afterEach(async () => {
    session.dispose();
    await repo.dispose();
  });

  async function start(refFilter?: RefFilter): Promise<void> {
    ({ session, messages } = startSession({ repositoryRoot: repo.path, gitPath: 'git', pageSize: 1, refFilter }));
    await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
  }

  function loadedSubjects(): string[] {
    return messages.flatMap((m) => (m.type === 'rows' || m.type === 'appendRows' ? m.rows.flatMap((row) => ('hash' in row ? [row.subject] : [])) : []));
  }

  it('loads the pages up to the commit, then reveals it with the file', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    await repo.commit('two');
    await start();

    await session.revealCommit(old, 'a.txt');

    expect(loadedSubjects()).toEqual(['two', 'one', 'old']);
    expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: old, path: 'a.txt' });
  });

  it('shows a commit the ref filter does not draw as a hash search of all branches, loading no pages', async () => {
    await repo.commit('root');
    await repo.branch('other');
    const drawnOnlyByMain = await repo.commit('on main', { files: { 'a.txt': 'a\n' } });
    await repo.checkout('other');
    await repo.commit('on other');
    await start(['refs/heads/other']);

    await session.revealCommit(drawnOnlyByMain, 'a.txt');

    expect(loadedSubjects()).toEqual(['on other']);
    expect(messages.at(-1)).toEqual({ type: 'showSearch', text: `hash:${drawnOnlyByMain}`, allBranches: true });
  });

  it('drops a reveal a newer one replaces', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    const newest = await repo.commit('two', { files: { 'b.txt': 'b\n' } });
    await start();

    await Promise.all([session.revealCommit(old, 'a.txt'), session.revealCommit(newest, 'b.txt')]);

    expect(messages.filter((m) => m.type === 'revealCommit')).toEqual([{ type: 'revealCommit', hash: newest, path: 'b.txt' }]);
  });

  it('drops the hash search of a reveal a newer one replaces', async () => {
    await repo.commit('root');
    await repo.branch('other');
    const undrawn = await repo.commit('on main', { files: { 'a.txt': 'a\n' } });
    await repo.checkout('other');
    const drawn = await repo.commit('on other', { files: { 'b.txt': 'b\n' } });
    await start(['refs/heads/other']);

    await Promise.all([session.revealCommit(undrawn, 'a.txt'), session.revealCommit(drawn, 'b.txt')]);

    expect(messages.filter((m) => m.type === 'showSearch' || m.type === 'revealCommit')).toEqual([{ type: 'revealCommit', hash: drawn, path: 'b.txt' }]);
  });

  it('drops a reveal a search replaces', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    await repo.commit('two');
    await start();

    await Promise.all([session.revealCommit(old, 'a.txt'), session.handle(search('one'))]);

    expect(messages.filter((m) => m.type === 'revealCommit')).toEqual([]);
  });

  it('drops the hash search of a reveal a search replaces', async () => {
    await repo.commit('root');
    await repo.branch('other');
    const undrawn = await repo.commit('on main', { files: { 'a.txt': 'a\n' } });
    await repo.checkout('other');
    await repo.commit('on other');
    await start(['refs/heads/other']);

    await Promise.all([session.revealCommit(undrawn, 'a.txt'), session.handle(search('other'))]);

    expect(messages.filter((m) => m.type === 'showSearch')).toEqual([]);
  });

  it('keeps a reveal through the same search sent again, as the view does for a new history', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    await repo.commit('two');
    await start();
    await session.handle(search('one'));

    await Promise.all([session.revealCommit(old, 'a.txt'), session.handle(search('one'))]);

    expect(messages.filter((m) => m.type === 'revealCommit')).toEqual([{ type: 'revealCommit', hash: old, path: 'a.txt' }]);
  });

  it('keeps a reveal through a cleared search', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    await repo.commit('two');
    await start();
    await session.handle(search('one'));

    await Promise.all([session.revealCommit(old, 'a.txt'), session.handle(search(' '))]);

    expect(messages.filter((m) => m.type === 'revealCommit')).toEqual([{ type: 'revealCommit', hash: old, path: 'a.txt' }]);
  });

  it('goes on revealing in the history a reload replaces', async () => {
    const old = await repo.commit('old', { files: { 'a.txt': 'a\n' } });
    await repo.commit('one');
    await repo.commit('two');
    await start();

    await Promise.all([session.revealCommit(old, 'a.txt'), session.refresh()]);

    expect(messages.filter((m) => m.type === 'revealCommit')).toEqual([{ type: 'revealCommit', hash: old, path: 'a.txt' }]);
  });
});

function search(text: string): SearchMessage {
  return { type: 'search', id: 1, text, matchCase: false, regex: false, allBranches: false, graph: false };
}
