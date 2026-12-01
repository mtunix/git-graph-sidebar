import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GraphSession } from '../src/core/graphSession';
import { GraphColor, PROTOCOL_VERSION, type CommitRow, type HostMessage, type RefFilter } from '../src/protocol';
import { FixtureRepo } from './fixture';

const ready = { type: 'ready', protocolVersion: PROTOCOL_VERSION };

describe('GraphSession ref filter', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];

  function start(refFilter?: RefFilter, pageSize = 200): void {
    messages = [];
    session = new GraphSession(
      { repositoryRoot: repo.path, gitPath: 'git', pageSize, refFilter },
      (message) => messages.push(message),
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.resolve(),
    );
  }

  function rows(): (readonly CommitRow[])[] {
    return messages.flatMap((message) => (message.type === 'rows' || message.type === 'appendRows' ? [message.rows.filter((row) => 'hash' in row)] : []));
  }

  /** Subjects of every page posted, newest first. */
  function subjects(): string[][] {
    return rows().map((page) => page.map((row) => row.subject));
  }

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    session.dispose();
    await repo.dispose();
  });

  it('draws only the current branch by default', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('other');
    await repo.checkout('main');
    await repo.commit('main');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['main', 'root']]);
  });

  it('draws every branch, remote branch and tag for All', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('branch');
    await repo.commit('tagged');
    await repo.tag('v1', { message: 'annotated' });
    await repo.git('reset', '--quiet', '--hard', 'HEAD~1');
    await repo.addRemote('origin');
    await repo.commit('remote');
    await repo.push('origin', 'other');
    await repo.git('reset', '--quiet', '--hard', 'HEAD~1');
    await repo.checkout('main');
    start();

    await session.handle({ type: 'setRefFilter', filter: 'all' });

    expect(subjects()).toEqual([['remote', 'tagged', 'branch', 'root']]);
  });

  it('lists branches, remote branches and tags for the picker, without remote HEADs or tags at trees', async () => {
    const root = await repo.commit('root', { files: { 'a.txt': 'a' } });
    await repo.tag('v1', { message: 'annotated' });
    await repo.tag('tree', { target: 'HEAD^{tree}' });
    await repo.addRemote('origin');
    await repo.push('origin', 'main');
    await repo.git('remote', 'set-head', 'origin', 'main');
    start();

    const refs = await session.readRefs();

    expect(refs.all).toEqual([
      { id: 'refs/heads/main', name: 'main', kind: 'head', revision: root },
      { id: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', revision: root },
      { id: 'refs/tags/v1', name: 'v1', kind: 'tag', revision: root },
    ]);
  });

  it('draws the commits of a remote upstream for Auto', async () => {
    await repo.commit('root');
    await repo.addRemote('origin');
    await repo.branch('ahead');
    await repo.checkout('ahead');
    await repo.commit('upstream');
    await repo.push('origin', 'ahead:main');
    await repo.checkout('main');
    await repo.git('branch', '--quiet', '--set-upstream-to=origin/main');
    await repo.git('branch', '--quiet', '--delete', '--force', 'ahead');
    await repo.commit('local');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['local', 'upstream', 'root']]);
  });

  it('draws the commits of a local upstream for Auto', async () => {
    await repo.commit('root');
    await repo.branch('trunk');
    await repo.checkout('trunk');
    await repo.commit('upstream');
    await repo.checkout('main');
    await repo.git('branch', '--quiet', '--set-upstream-to=trunk');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['upstream', 'root']]);
  });

  it('ignores an upstream whose ref is gone for Auto', async () => {
    await repo.commit('root');
    await repo.addRemote('origin');
    await repo.push('origin', 'main', { setUpstream: true });
    await repo.git('update-ref', '-d', 'refs/remotes/origin/main');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['root']]);
  });

  it('ignores an upstream that is a tag for Auto', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('tagged');
    await repo.tag('v1');
    await repo.checkout('main');
    await repo.git('config', 'branch.main.remote', '.');
    await repo.git('config', 'branch.main.merge', 'refs/tags/v1');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['root']]);
  });

  it('draws only HEAD when detached for Auto', async () => {
    await repo.commit('root');
    await repo.commit('detached');
    await repo.commit('main');
    await repo.checkout('HEAD~1');
    start();

    await session.handle(ready);

    expect(subjects()).toEqual([['detached', 'root']]);
  });

  it('draws a detached HEAD on no branch for All', async () => {
    await repo.commit('root');
    await repo.checkout('--detach');
    await repo.commit('detached');
    await repo.git('branch', '--delete', 'main');
    start('all');

    await session.handle(ready);

    expect(subjects()).toEqual([['detached', 'root']]);
  });

  describe('base for Auto', () => {
    let devStart: string;

    // origin/dev gains `dev ahead` after `feature` exists; Auto draws it only when origin/dev is the base.
    beforeEach(async () => {
      await repo.commit('root');
      await repo.addRemote('origin');
      await repo.branch('dev');
      await repo.checkout('dev');
      devStart = await repo.commit('dev start');
      await repo.push('origin', 'dev', { setUpstream: true });
    });

    async function advanceDev(): Promise<void> {
      await repo.checkout('dev');
      await repo.commit('dev ahead');
      await repo.push('origin', 'dev');
      await repo.checkout('feature');
    }

    it.each<[string, () => Promise<void>]>([
      [
        'the remote branch in branch.<name>.vscode-merge-base',
        async () => {
          await repo.branch('feature', devStart);
          await repo.git('config', 'branch.feature.vscode-merge-base', 'origin/dev');
        },
      ],
      ['the remote branch it was created from', () => repo.git('branch', '--quiet', '--no-track', 'feature', 'origin/dev').then(() => undefined)],
      ['the upstream of the local branch it was created from', () => repo.branch('feature', 'dev')],
      [
        'the upstream of the branch checked out when it was created from HEAD',
        () => repo.git('checkout', '--quiet', '-b', 'feature').then(() => undefined),
      ],
      [
        "the default remote's HEAD",
        async () => {
          await repo.branch('feature', devStart);
          await repo.git('remote', 'set-head', 'origin', 'dev');
        },
      ],
      [
        "origin's HEAD over the first remote's",
        async () => {
          await repo.branch('feature', devStart);
          await repo.addRemote('alpha');
          await repo.push('alpha', 'main');
          await repo.git('remote', 'set-head', 'alpha', 'main');
          await repo.git('remote', 'set-head', 'origin', 'dev');
        },
      ],
    ])('is %s', async (_, createFeature) => {
      await createFeature();
      await repo.checkout('feature');
      await advanceDev();
      start();

      await session.handle(ready);

      expect(subjects()).toEqual([['dev ahead', 'dev start', 'root']]);
    });

    it("is the first remote's HEAD without origin", async () => {
      await repo.git('remote', 'rename', 'origin', 'fork');
      await repo.branch('feature', devStart);
      await repo.git('remote', 'set-head', 'fork', 'dev');
      await repo.checkout('feature');
      await repo.checkout('dev');
      await repo.commit('dev ahead');
      await repo.push('fork', 'dev');
      await repo.checkout('feature');
      start();

      await session.handle(ready);

      expect(subjects()).toEqual([['dev ahead', 'dev start', 'root']]);
    });

    it('is dropped when it is the upstream', async () => {
      await repo.git('branch', '--quiet', '--track', 'feature', 'origin/dev');
      await repo.checkout('feature');
      start();

      const refs = await session.readRefs();

      expect([refs.current.name, refs.upstream?.name, refs.base?.name]).toEqual(['feature', 'origin/dev', undefined]);
    });

    it('ignores a local branch in branch.<name>.vscode-merge-base', async () => {
      await repo.branch('feature', devStart);
      await repo.git('config', 'branch.feature.vscode-merge-base', 'dev');
      await repo.checkout('feature');
      await advanceDev();
      start();

      await session.handle(ready);

      expect(subjects()).toEqual([['dev start', 'root']]);
    });
  });

  describe('colours for Auto', () => {
    /** main merges dev, origin/dev is the base and origin/main, at the root, the upstream. */
    async function mergeOfBase(): Promise<Record<'root' | 'dev' | 'work' | 'merge', string>> {
      const root = await repo.commit('root');
      await repo.addRemote('origin');
      await repo.push('origin', 'main', { setUpstream: true });
      await repo.branch('dev');
      await repo.checkout('dev');
      const dev = await repo.commit('dev');
      await repo.push('origin', 'dev');
      await repo.git('remote', 'set-head', 'origin', 'dev');
      await repo.checkout('main');
      const work = await repo.commit('work');
      const merge = await repo.merge('merge', 'dev');
      return { root, dev, work, merge };
    }

    async function loadAll(pageSize: number): Promise<CommitRow[]> {
      start('auto', pageSize);
      await session.handle(ready);
      while (rows().at(-1)?.length !== 0) {
        await session.handle({ type: 'loadNextPage' });
      }
      return rows().flat();
    }

    it('badges the current branch, upstream and base in their ref colours and leaves other refs uncoloured', async () => {
      const { root, dev, work, merge } = await mergeOfBase();

      expect((await loadAll(200)).map((row) => [row.hash, row.refs])).toEqual([
        [merge, [{ id: 'refs/heads/main', name: 'main', kind: 'head', color: GraphColor.historyItemRef }]],
        [
          dev,
          [
            { id: 'refs/remotes/origin/dev', name: 'origin/dev', kind: 'remote', color: GraphColor.historyItemBaseRef },
            { id: 'refs/heads/dev', name: 'dev', kind: 'branch' },
          ],
        ],
        [work, []],
        [root, [{ id: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', color: GraphColor.historyItemRemoteRef }]],
      ]);
    });

    it('colours the lane merged in from the base by its ref, on any page split', async () => {
      await mergeOfBase();
      const singlePage = await loadAll(200);
      session.dispose();

      const paged = await loadAll(1);

      expect(singlePage[0]?.graph.curves).toContainEqual({ kind: 'branch', to: 1, color: GraphColor.historyItemBaseRef });
      expect(paged).toEqual(singlePage);
    });
  });

  it('draws only the chosen refs', async () => {
    await repo.commit('root');
    for (const name of ['one', 'two', 'three']) {
      await repo.branch(name, 'main');
      await repo.checkout(name);
      await repo.commit(name);
    }
    await repo.checkout('main');
    start();

    await session.handle({ type: 'setRefFilter', filter: ['refs/heads/one', 'refs/heads/three', 'refs/heads/gone'] });

    expect(subjects()).toEqual([['three', 'one', 'root']]);
  });

  it('falls back to Auto when none of the chosen refs exist', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('other');
    await repo.checkout('main');
    start(['refs/heads/gone']);

    await session.handle(ready);

    expect(subjects()).toEqual([['root']]);
  });

  it('starts with the ref filter it is constructed with', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('other');
    await repo.checkout('main');
    start(['refs/heads/other']);

    await session.handle(ready);

    expect(subjects()).toEqual([['other', 'root']]);
  });

  it('reloads from the newest commit when the ref filter changes', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('other');
    await repo.checkout('main');
    start();
    await session.handle(ready);

    await session.handle({ type: 'setRefFilter', filter: 'all' });

    expect(messages.map((message) => message.type)).toEqual(['rows', 'rows']);
    expect(subjects()).toEqual([['root'], ['other', 'root']]);
  });

  it('cancels the load in flight when the ref filter changes', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('other');
    await repo.checkout('main');
    start();

    await Promise.all([session.handle(ready), session.handle({ type: 'setRefFilter', filter: 'all' })]);

    expect(subjects()).toEqual([['other', 'root']]);
  });

  it.each([
    ['a number', 42],
    ['a list with a non-string', ['refs/heads/main', 1]],
    ['an unknown keyword', 'some'],
  ])('rejects a ref filter that is %s', async (_, filter) => {
    await repo.commit('root');
    start();

    await expect(session.handle({ type: 'setRefFilter', filter })).rejects.toThrow('Unsupported webview message');
    expect(messages).toEqual([]);
  });
});
