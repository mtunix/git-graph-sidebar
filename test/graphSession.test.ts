import { mkdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readShownFiles } from '../src/core/commitFiles';
import type { FileView, GraphSession, ShownChanges } from '../src/core/graphSession';
import { shownComparison, type DiffRequest } from '../src/core/revision';
import type { ReviewPosition, ReviewStart } from '../src/core/reviewNavigator';
import { GraphColor, PROTOCOL_VERSION, type CommitRef, type HistoryRow, type HostMessage, type RefFilter, type RowGraph } from '../src/protocol';
import { FixtureRepo } from './fixture';
import { startSession } from './session';

const ready = { type: 'ready', protocolVersion: PROTOCOL_VERSION };
const nextPage = { type: 'loadNextPage' };
const retry = { type: 'retry' };
const { foreground1: F1, foreground2: F2, historyItemRef: R, historyItemRemoteRef: REMOTE, historyItemBaseRef: BASE } = GraphColor;
const GRACE = { name: 'Grace Hopper', email: 'grace@example.com' };

/** Git's error, when `message` is the gitFailed state. */
function gitFailure(message: HostMessage | undefined): string | undefined {
  return message?.type === 'emptyState' && message.reason === 'gitFailed' ? message.message : undefined;
}

/** Git's error and whether the page below the rows failed, when `message` reports a failure over the rows. */
function gitErrorOver(message: HostMessage | undefined): [message: string, nextPage: boolean] | undefined {
  return message?.type === 'gitError' && message.error !== undefined ? [message.error.message, message.error.nextPage] : undefined;
}

describe('GraphSession', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];
  let diffs: DiffRequest[];
  let copied: string[];
  let reviews: ReviewStart[];
  let shown: FileView[];
  let opened: string[];

  function start(pageSize: number, refFilter?: RefFilter, shownChanges?: ShownChanges): void {
    ({ session, messages, diffs, copied, reviews, shown, opened } = startSession({
      repositoryRoot: repo.path,
      gitPath: 'git',
      pageSize,
      refFilter,
      shownChanges,
    }));
  }

  /** base ← t1 ← t2 on topic and base ← m1 ← m2 on main, committed alternately, then main merges topic. */
  async function interleavedMerge(): Promise<Record<'base' | 't1' | 'm1' | 't2' | 'm2' | 'merge', string>> {
    const base = await repo.commit('base');
    await repo.branch('topic');
    await repo.checkout('topic');
    const t1 = await repo.commit('t1');
    await repo.checkout('main');
    const m1 = await repo.commit('m1');
    await repo.checkout('topic');
    const t2 = await repo.commit('t2');
    await repo.checkout('main');
    const m2 = await repo.commit('m2');
    const merge = await repo.merge('merge', 'topic');
    return { base, t1, m1, t2, m2, merge };
  }

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    session.dispose();
    await repo.dispose();
  });

  it('answers ready with the first page of HEAD history, newest first', async () => {
    await repo.commit('first');
    const second = await repo.commit('second');
    const third = await repo.commit('third: with | separators\tand ünïcode');
    start(2);

    await session.handle(ready);

    expect(messages).toEqual([
      {
        type: 'rows',
        rows: [
          expect.objectContaining({ hash: third, subject: 'third: with | separators\tand ünïcode' }),
          expect.objectContaining({ hash: second, subject: 'second' }),
        ],
      },
    ]);
  });

  it('gives each row its author and author date', async () => {
    const hash = await repo.commit('only', {
      author: GRACE,
      date: new Date('2024-02-01T10:00:00Z'),
      committerDate: new Date('2024-03-01T10:00:00Z'),
    });
    start(200);

    await session.handle(ready);

    expect(messages).toEqual([
      { type: 'rows', rows: [expect.objectContaining({ hash, author: 'Grace Hopper', authorDate: Date.parse('2024-02-01T10:00:00Z') })] },
    ]);
  });

  describe('paging', () => {
    function pages(): [string, readonly HistoryRow[]][] {
      return messages.flatMap((message): [string, readonly HistoryRow[]][] => (message.type === 'rows' || message.type === 'appendRows' ? [[message.type, message.rows]] : []));
    }

    function hashes(): [string, string[]][] {
      return pages().map(([type, rows]) => [type, rows.map((row) => ('hash' in row ? row.hash : row.direction))]);
    }

    it('pages through history on request, each commit once in topological order, then an empty page', async () => {
      const { base, t1, m1, t2, m2, merge } = await interleavedMerge();
      start(2);

      await session.handle(ready);
      await session.handle(nextPage);
      await session.handle(nextPage);
      await session.handle(nextPage);

      expect(hashes()).toEqual([
        ['rows', [merge, t2]],
        ['appendRows', [t1, m2]],
        ['appendRows', [m1, base]],
        ['appendRows', []],
      ]);
    });

    it.each([1, 2, 4, 5])('lays out pages of %i commits like a single-page load', async (pageSize) => {
      await interleavedMerge();
      start(200);
      await session.handle(ready);
      const singlePage = pages().flatMap(([, rows]) => rows);
      session.dispose();
      start(pageSize);

      await session.handle(ready);
      while (pages().at(-1)?.[1].length !== 0) {
        await session.handle(nextPage);
      }

      expect(pages().flatMap(([, rows]) => rows)).toEqual(singlePage);
    });

    it('continues the history it started with when HEAD moves between pages', async () => {
      const first = await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      start(2);
      await session.handle(ready);

      await repo.commit('fourth');
      await session.handle(nextPage);

      expect(hashes()).toEqual([
        ['rows', [third, second]],
        ['appendRows', [first]],
      ]);
    });

    it('loads one page for requests made while it loads', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      start(1);
      await session.handle(ready);

      await Promise.all([session.handle(nextPage), session.handle(nextPage)]);

      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
      ]);
    });

    // Page size 1 leaves the next page already read from git, so only the check after reading can drop it.
    it('drops the page in flight when ready starts history over', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      start(1);
      await session.handle(ready);

      await Promise.all([session.handle(nextPage), session.handle(ready)]);
      await session.handle(nextPage);

      expect(hashes()).toEqual([
        ['rows', [third]],
        ['rows', [third]],
        ['appendRows', [second]],
      ]);
    });

    it('keeps the loaded rows when a later page fails, and loads that page on retry', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      const restore = await repo.hideCommit(second);
      start(1);
      await session.handle(ready);

      await session.handle(nextPage);
      await restore();
      await session.handle(retry);

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError', 'appendRows', 'gitError']);
      expect(gitErrorOver(messages[1])).toEqual([expect.stringContaining(second), true]);
      expect(messages[3]).toEqual({ type: 'gitError' });
      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
      ]);
    });

    it('loads a failed page once for a retry made while the previous retry loads it', async () => {
      const first = await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      const restore = await repo.hideCommit(second);
      start(1);
      await session.handle(ready);
      await session.handle(nextPage);
      await restore();

      const retrying = session.handle(retry);
      // The first retry is waiting for git.
      await new Promise((resolve) => setImmediate(resolve));
      await Promise.all([retrying, session.handle(retry)]);
      await session.handle(nextPage);

      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
        ['appendRows', [first]],
      ]);
    });

    it("keeps a failed page's error and retry through a failed and a passing ref check", async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      const restore = await repo.hideCommit(second);
      start(1);
      await session.handle(ready);
      await session.handle(nextPage);
      await restore();

      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      await session.repositoryChanged();
      await rename(join(repo.path, 'git-away'), join(repo.path, '.git'));
      await session.repositoryChanged();
      await session.handle(retry);

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError', 'appendRows', 'gitError']);
      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
      ]);
    });
  });

  it('posts nothing for a load cancelled by dispose', async () => {
    await repo.commit('only');
    start(200);

    const loading = session.handle(ready);
    session.dispose();
    await loading;

    expect(messages).toEqual([]);
  });

  it('answers ready in a repository without commits with the noCommits state', async () => {
    start(200);

    await session.handle(ready);

    expect(messages).toEqual([{ type: 'emptyState', reason: 'noCommits' }]);
  });

  it("answers ready outside a repository with git's error", async () => {
    await repo.commit('only');
    await rm(join(repo.path, '.git'), { recursive: true });
    start(200);

    await session.handle(ready);

    expect(messages).toHaveLength(1);
    expect(gitFailure(messages[0])).toMatch(/^git [a-z-]+ exited with code 128: fatal: not a git repository/);
  });

  /** main and side each add a file of their own to base, then main merges side, and any further branches given. */
  async function mergedParents(...more: readonly string[]): Promise<Record<'base' | 'main' | 'side' | 'third' | 'merge', string>> {
    const base = await repo.commit('base', { files: { 'base.txt': 'b\n' } });
    const tips: string[] = [];
    for (const branch of ['side', ...more]) {
      await repo.branch(branch);
      await repo.checkout(branch);
      tips.push(await repo.commit(`${branch} work`, { files: { [`${branch}/a.txt`]: `${branch}\n` } }));
      await repo.checkout('main');
    }
    const main = await repo.commit('main work', { files: { 'main/b.txt': 'm\n' } });
    const merge = await repo.merge('merge', 'side', ...more);
    return { base, main, side: tips[0] ?? '', third: tips[1] ?? '', merge };
  }

  describe('expandCommit', () => {
    async function expand(hash: string): Promise<HostMessage[]> {
      start(200);
      await session.handle({ type: 'expandCommit', hash });
      return messages;
    }

    it('lists a modified file with its line counts', async () => {
      await repo.commit('add', { files: { 'a.txt': 'one\ntwo\n' } });
      const hash = await repo.commit('edit', { files: { 'a.txt': 'one\nTWO\nthree\n' } });

      expect(await expand(hash)).toEqual([
        { type: 'commitFiles', hash, files: [{ status: 'M', path: 'a.txt', lines: { added: 2, removed: 1 } }] },
      ]);
    });

    it('lists added and deleted files', async () => {
      await repo.commit('add', { files: { 'gone.txt': 'x\ny\n' } });
      const hash = await repo.commit('swap', { files: { 'gone.txt': null, 'dir/new.txt': 'n\n' } });

      expect(await expand(hash)).toEqual([
        {
          type: 'commitFiles',
          hash,
          files: [
            { status: 'A', path: 'dir/new.txt', lines: { added: 1, removed: 0 } },
            { status: 'D', path: 'gone.txt', lines: { added: 0, removed: 2 } },
          ],
        },
      ]);
    });

    it('lists a rename with its old path, among other changes', async () => {
      await repo.commit('add', { files: { 'old.txt': 'a\nb\nc\nd\ne\n', 'z.txt': 'z\n' } });
      const hash = await repo.commit('move', { renames: { 'old.txt': 'src/new.txt' }, files: { 'src/new.txt': 'a\nb\nc\nd\nE\n', 'z.txt': 'zz\n' } });

      expect(await expand(hash)).toEqual([
        {
          type: 'commitFiles',
          hash,
          files: [
            { status: 'R', oldPath: 'old.txt', path: 'src/new.txt', lines: { added: 1, removed: 1 } },
            { status: 'M', path: 'z.txt', lines: { added: 1, removed: 1 } },
          ],
        },
      ]);
    });

    it('lists a binary file without line counts', async () => {
      await repo.commit('add', { files: { 'a.txt': 'a\n' } });
      const hash = await repo.commit('binary', { files: { 'image.bin': 'PNG\0\x01' } });

      expect(await expand(hash)).toEqual([{ type: 'commitFiles', hash, files: [{ status: 'A', path: 'image.bin' }] }]);
    });

    it('lists a type change as a modification', async () => {
      await repo.commit('add', { files: { 'link.txt': 'target.txt' } });
      await unlink(join(repo.path, 'link.txt'));
      await symlink('target.txt', join(repo.path, 'link.txt'));
      await repo.git('add', 'link.txt');
      const hash = await repo.commit('retype');

      expect(await expand(hash)).toEqual([
        { type: 'commitFiles', hash, files: [{ status: 'M', path: 'link.txt', lines: { added: 0, removed: 0 } }] },
      ]);
    });

    it('lists every file of a root commit as added', async () => {
      const hash = await repo.commit('root', { files: { 'a.txt': 'a\n' } });

      expect(await expand(hash)).toEqual([
        { type: 'commitFiles', hash, files: [{ status: 'A', path: 'a.txt', lines: { added: 1, removed: 0 } }] },
      ]);
    });

    it("lists a merge against its first parent, naming the merge's parents", async () => {
      const { main, side, merge } = await mergedParents();

      expect(await expand(merge)).toEqual([
        { type: 'commitFiles', hash: merge, parents: [main, side], files: [{ status: 'A', path: 'side/a.txt', lines: { added: 1, removed: 0 } }] },
      ]);
    });

    it('lists a merge against its second parent', async () => {
      const { main, side, merge } = await mergedParents();
      start(200);

      await session.handle({ type: 'expandCommit', hash: merge, parent: side });

      expect(messages).toEqual([
        {
          type: 'commitFiles',
          hash: merge,
          parent: side,
          parents: [main, side],
          files: [{ status: 'A', path: 'main/b.txt', lines: { added: 1, removed: 0 } }],
        },
      ]);
    });

    it('lists an octopus merge against its third parent', async () => {
      const { main, side, third, merge } = await mergedParents('third');
      start(200);

      await session.handle({ type: 'expandCommit', hash: merge, parent: third });

      expect(messages).toEqual([
        {
          type: 'commitFiles',
          hash: merge,
          parent: third,
          parents: [main, side, third],
          files: [
            { status: 'A', path: 'main/b.txt', lines: { added: 1, removed: 0 } },
            { status: 'A', path: 'side/a.txt', lines: { added: 1, removed: 0 } },
          ],
        },
      ]);
    });

    it("keeps a merge's file lists apart per parent", async () => {
      const { side, merge } = await mergedParents();
      start(200);

      await session.handle({ type: 'expandCommit', hash: merge });
      await session.handle({ type: 'expandCommit', hash: merge, parent: side });

      const paths = messages.map((message) => (message.type === 'commitFiles' ? message.files.map((file) => file.path) : []));
      expect(paths).toEqual([['side/a.txt'], ['main/b.txt']]);
    });

    it('rejects a parent the commit does not have', async () => {
      const { base, merge } = await mergedParents();
      start(200);

      await expect(session.handle({ type: 'expandCommit', hash: merge, parent: base })).rejects.toThrow(`${base} is not a parent of ${merge}`);
      expect(messages).toEqual([]);
    });
  });

  describe('loadCommitDetails', () => {
    async function details(hash: string): Promise<HostMessage[]> {
      start(200);
      await session.handle({ type: 'loadCommitDetails', hash });
      return messages;
    }

    it('details a commit: author, a differing committer with their own date, full message, stats against its first parent', async () => {
      await repo.commit('add', { files: { 'a.txt': 'a\nb\n', 'gone.txt': 'g\n' } });
      const hash = await repo.commit('subject', {
        body: 'Body <b>line</b>\n\n  indented',
        files: { 'a.txt': 'a\nB\nc\n', 'gone.txt': null, 'image.bin': 'PNG\0\x01' },
        committer: GRACE,
        date: new Date('2024-02-01T10:00:00Z'),
        committerDate: new Date('2024-03-01T10:00:00Z'),
      });

      expect(await details(hash)).toEqual([
        {
          type: 'commitDetails',
          hash,
          details: {
            author: { name: 'Ada Lovelace', email: 'ada@example.com', date: Date.parse('2024-02-01T10:00:00Z') },
            committer: { name: 'Grace Hopper', email: 'grace@example.com', date: Date.parse('2024-03-01T10:00:00Z') },
            message: 'subject\n\nBody <b>line</b>\n\n  indented',
            stats: { files: 3, added: 2, removed: 2 },
          },
        },
      ]);
    });

    it('details a root commit against the empty tree, without a committer when it is the author', async () => {
      const hash = await repo.commit('root', { files: { 'a.txt': 'a\nb\n' }, date: new Date('2024-02-01T10:00:00Z') });

      expect(await details(hash)).toEqual([
        {
          type: 'commitDetails',
          hash,
          details: {
            author: { name: 'Ada Lovelace', email: 'ada@example.com', date: Date.parse('2024-02-01T10:00:00Z') },
            message: 'root',
            stats: { files: 1, added: 2, removed: 0 },
          },
        },
      ]);
    });

    it('details the committer when only the email differs', async () => {
      const hash = await repo.commit('only', { committer: { name: 'Ada Lovelace', email: 'ada@work.example' } });

      const [message] = await details(hash);

      expect(message?.type === 'commitDetails' ? message.details.committer?.email : undefined).toBe('ada@work.example');
    });
  });

  it('copies a full hash to the clipboard', async () => {
    const hash = await repo.commit('only');
    start(200);

    await session.handle({ type: 'copyHash', hash });

    expect(copied).toEqual([hash]);
  });

  it('copies a commit message with its body', async () => {
    const hash = await repo.commit('subject', { body: 'body\n\n  indented' });
    start(200);

    await session.handle({ type: 'copyMessage', hash });

    expect(copied).toEqual(['subject\n\nbody\n\n  indented']);
  });

  describe('openDiff', () => {
    let parent: string;
    let hash: string;

    beforeEach(async () => {
      parent = await repo.commit('base', { files: { 'mod.txt': 'a\n', 'del.txt': 'd\n', 'old.txt': 'r\nr\nr\nr\n' } });
      hash = await repo.commit('change', {
        renames: { 'old.txt': 'new.txt' },
        files: { 'mod.txt': 'b\n', 'del.txt': null, 'add.txt': 'n\n' },
      });
      start(200);
    });

    async function open(path: string, preview = true): Promise<DiffRequest[]> {
      await session.handle({ type: 'openDiff', hash, path, preview });
      return diffs;
    }

    it('diffs a modified file between parent and commit', async () => {
      expect(await open('mod.txt')).toEqual([
        {
          comparison: { commit: hash, base: parent, parents: [parent] },
          left: { repositoryRoot: repo.path, revision: parent, path: 'mod.txt' },
          right: { repositoryRoot: repo.path, revision: hash, path: 'mod.txt' },
          preview: true,
        },
      ]);
    });

    it('diffs an added file against an empty left side', async () => {
      expect(await open('add.txt', false)).toEqual([
        {
          comparison: { commit: hash, base: parent, parents: [parent] },
          left: { repositoryRoot: repo.path, path: 'add.txt' },
          right: { repositoryRoot: repo.path, revision: hash, path: 'add.txt' },
          preview: false,
        },
      ]);
    });

    it('diffs a deleted file against an empty right side that names the commit', async () => {
      expect(await open('del.txt')).toEqual([
        {
          comparison: { commit: hash, base: parent, parents: [parent] },
          left: { repositoryRoot: repo.path, revision: parent, path: 'del.txt' },
          right: { repositoryRoot: repo.path, path: 'del.txt', commit: hash },
          preview: true,
        },
      ]);
    });

    it('diffs a rename from its old path', async () => {
      expect(await open('new.txt')).toEqual([
        {
          comparison: { commit: hash, base: parent, parents: [parent] },
          left: { repositoryRoot: repo.path, revision: parent, path: 'old.txt' },
          right: { repositoryRoot: repo.path, revision: hash, path: 'new.txt' },
          preview: true,
        },
      ]);
    });

    it('rejects a path the commit did not change', async () => {
      await expect(open('untouched.txt')).rejects.toThrow(`untouched.txt is not changed by ${hash}`);
      expect(diffs).toEqual([]);
    });
  });

  describe('startReview', () => {
    it("starts the review at the focused file, among the commit's files in sidebar order", async () => {
      const parent = await repo.commit('base', { files: { 'a.txt': 'a\n', 'b.txt': 'b\n' } });
      const hash = await repo.commit('change', { files: { 'a.txt': 'A\n', 'b.txt': 'B\n' } });
      start(200);

      await session.handle({ type: 'startReview', hash, path: 'b.txt' });

      expect(reviews).toEqual([
        {
          repositoryRoot: repo.path,
          commit: hash,
          base: parent,
          parents: [parent],
          files: [expect.objectContaining({ path: 'a.txt' }), expect.objectContaining({ path: 'b.txt' })],
          index: 1,
        },
      ]);
    });

    it('starts the review at the first file from a focused commit', async () => {
      await repo.commit('base', { files: { 'a.txt': 'a\n', 'b.txt': 'b\n' } });
      const hash = await repo.commit('change', { files: { 'a.txt': 'A\n', 'b.txt': 'B\n' } });
      start(200);

      await session.handle({ type: 'startReview', hash });

      expect(reviews).toEqual([expect.objectContaining({ commit: hash, index: 0 })]);
    });

    it('starts nothing for a file the commit did not change', async () => {
      const hash = await repo.commit('change', { files: { 'a.txt': 'a\n' } });
      start(200);

      await session.handle({ type: 'startReview', hash, path: 'untouched.txt' });

      expect(reviews).toEqual([]);
    });
  });

  describe('a merge against a chosen parent', () => {
    let merged: Record<'base' | 'main' | 'side' | 'third' | 'merge', string>;

    beforeEach(async () => {
      merged = await mergedParents();
      start(200);
    });

    it('diffs a file against the parent, naming it on the right', async () => {
      const { main, side, merge } = merged;

      await session.handle({ type: 'openDiff', hash: merge, parent: side, path: 'main/b.txt', preview: true });

      expect(diffs).toEqual([
        {
          comparison: { commit: merge, base: side, parents: [main, side] },
          left: { repositoryRoot: repo.path, path: 'main/b.txt' },
          right: { repositoryRoot: repo.path, revision: merge, path: 'main/b.txt', base: side },
          preview: true,
        },
      ]);
    });

    it('names no parent on the right of a diff against the first parent', async () => {
      await session.handle({ type: 'openDiff', hash: merged.merge, path: 'side/a.txt', preview: true });

      expect(diffs[0]?.right).toEqual({ repositoryRoot: repo.path, revision: merged.merge, path: 'side/a.txt' });
    });

    it("starts the review among the files against the parent", async () => {
      const { main, side, merge } = merged;

      await session.handle({ type: 'startReview', hash: merge, parent: side });

      expect(reviews).toEqual([
        { repositoryRoot: repo.path, commit: merge, base: side, parents: [main, side], files: [expect.objectContaining({ path: 'main/b.txt' })], index: 0 },
      ]);
    });

    it("reads a clicked diff's files back from its right side, as F7 in it steps through them", async () => {
      const { main, side, merge } = merged;
      await session.handle({ type: 'openDiff', hash: merge, parent: side, path: 'main/b.txt', preview: true });
      const right = diffs[0]?.right;

      const comparison = right === undefined || 'absolutePath' in right ? undefined : shownComparison(right);
      const shown = comparison === undefined ? undefined : await readShownFiles('git', repo.path, comparison, new AbortController().signal);

      expect(shown).toEqual({ commit: merge, base: side, parents: [main, side], files: [expect.objectContaining({ path: 'main/b.txt' })] });
    });

    it('shows the review file of a diff against the parent with that parent', () => {
      session.showReviewPosition({ repositoryRoot: repo.path, commit: merged.merge, base: merged.side, path: 'main/b.txt' });

      expect(messages).toEqual([{ type: 'reviewFile', file: { hash: merged.merge, parent: merged.side, path: 'main/b.txt' } }]);
    });
  });

  describe('review position', () => {
    const position = (repositoryRoot: string): ReviewPosition => ({ repositoryRoot, commit: 'c'.repeat(40), path: 'a.txt' });

    beforeEach(() => {
      start(200);
    });

    it('shows the review file of its repository', () => {
      session.showReviewPosition(position(repo.path));

      expect(messages).toEqual([{ type: 'reviewFile', file: { hash: 'c'.repeat(40), path: 'a.txt' } }]);
    });

    it('shows the review file of a range by its direction', () => {
      session.showReviewPosition({ ...position(repo.path), direction: 'incoming' });

      expect(messages).toEqual([{ type: 'reviewFile', file: { direction: 'incoming', path: 'a.txt' } }]);
    });

    it('shows no review file for a review in another repository', () => {
      session.showReviewPosition(position(repo.path));
      session.showReviewPosition(position('/elsewhere'));

      expect(messages.at(-1)).toEqual({ type: 'reviewFile' });
    });

    it('shows the review file again to a webview that mounts again', async () => {
      await repo.commit('only');
      session.showReviewPosition(position(repo.path));
      messages.length = 0;

      await session.handle(ready);

      expect(messages.filter((message) => message.type === 'reviewFile')).toEqual([{ type: 'reviewFile', file: { hash: 'c'.repeat(40), path: 'a.txt' } }]);
    });
  });

  describe('file actions', () => {
    let parent: string;
    let hash: string;

    beforeEach(async () => {
      parent = await repo.commit('base', { files: { 'mod.txt': 'a\n', 'del.txt': 'd\n' } });
      hash = await repo.commit('change', { files: { 'mod.txt': 'b\n', 'del.txt': null } });
      start(200);
    });

    it('opens a file as of the commit', async () => {
      await session.handle({ type: 'openFile', hash, path: 'mod.txt', at: 'revision' });

      expect(shown).toEqual([{ kind: 'revision', file: { repositoryRoot: repo.path, revision: hash, path: 'mod.txt' } }]);
    });

    it('opens a deleted file as of the parent, its last version', async () => {
      await session.handle({ type: 'openFile', hash, path: 'del.txt', at: 'revision' });

      expect(shown).toEqual([{ kind: 'revision', file: { repositoryRoot: repo.path, revision: parent, path: 'del.txt' } }]);
    });

    it('opens the working-tree copy of a file', async () => {
      await session.handle({ type: 'openFile', hash, path: 'mod.txt', at: 'workingTree' });

      expect(shown).toEqual([{ kind: 'workingTree', path: join(repo.path, 'mod.txt'), reveal: false }]);
    });

    it('reveals the working-tree copy of a file in the Explorer', async () => {
      await session.handle({ type: 'revealFile', hash, path: 'mod.txt' });

      expect(shown).toEqual([{ kind: 'workingTree', path: join(repo.path, 'mod.txt'), reveal: true }]);
    });

    it.each([
      ['opening', { type: 'openFile', at: 'workingTree' }],
      ['revealing', { type: 'revealFile' }],
    ])('reports a file the working tree no longer has when %s it', async (_, action) => {
      await session.handle({ ...action, hash, path: 'del.txt' });

      expect(shown).toEqual([{ kind: 'missing', path: 'del.txt' }]);
    });

    it('reports a file that is a directory in the working tree now', async () => {
      await rm(join(repo.path, 'mod.txt'));
      await mkdir(join(repo.path, 'mod.txt'));

      await session.handle({ type: 'openFile', hash, path: 'mod.txt', at: 'workingTree' });

      expect(shown).toEqual([{ kind: 'missing', path: 'mod.txt' }]);
    });

    it('copies the repository-relative path of a file', async () => {
      const nested = await repo.commit('nested', { files: { 'dir/sub.txt': 's\n' } });

      await session.handle({ type: 'copyPath', hash: nested, path: 'dir/sub.txt' });

      expect(copied).toEqual(['dir/sub.txt']);
    });

    it.each([
      ['openFile at the revision', { type: 'openFile', at: 'revision' }],
      ['openFile in the working tree', { type: 'openFile', at: 'workingTree' }],
      ['revealFile', { type: 'revealFile' }],
      ['copyPath', { type: 'copyPath' }],
    ])('rejects %s of a path the commit did not change', async (_, action) => {
      await expect(session.handle({ ...action, hash, path: 'untouched.txt' })).rejects.toThrow(`untouched.txt is not changed by ${hash}`);
      expect([shown, copied]).toEqual([[], []]);
    });
  });

  describe('open on remote', () => {
    const GITHUB = 'https://github.com/owner/repo.git';
    const GITLAB = 'git@gitlab.com:group/repo.git';
    const BITBUCKET = 'git@bitbucket.org:owner/repo.git';
    let hash: string;

    beforeEach(async () => {
      hash = await repo.commit('only');
    });

    function commitLinks(): HostMessage[] {
      return messages.filter((message) => message.type === 'commitLinks');
    }

    async function openOnRemote(): Promise<string[]> {
      start(200);
      await session.handle(ready);
      await session.handle({ type: 'openCommitOnRemote', hash });
      return opened;
    }

    it('links commits to the remote of the current branch upstream', async () => {
      await repo.git('remote', 'add', 'origin', GITHUB);
      await repo.addRemote('fork');
      await repo.push('fork', 'main', { setUpstream: true });
      await repo.git('remote', 'set-url', 'fork', GITLAB);

      expect(await openOnRemote()).toEqual([`https://gitlab.com/group/repo/-/commit/${hash}`]);
      expect(commitLinks()).toEqual([{ type: 'commitLinks', available: true }]);
    });

    it('links commits to origin when the current branch has no upstream', async () => {
      await repo.git('remote', 'add', 'alpha', BITBUCKET);
      await repo.git('remote', 'add', 'origin', GITHUB);

      expect(await openOnRemote()).toEqual([`https://github.com/owner/repo/commit/${hash}`]);
    });

    it('links commits of a detached HEAD to origin', async () => {
      await repo.git('remote', 'add', 'origin', GITHUB);
      await repo.checkout(hash);

      expect(await openOnRemote()).toEqual([`https://github.com/owner/repo/commit/${hash}`]);
    });

    it('links commits to the first remote, as git lists them, without origin or an upstream', async () => {
      await repo.git('remote', 'add', 'zeta', GITHUB);
      await repo.git('remote', 'add', 'alpha', BITBUCKET);

      expect(await openOnRemote()).toEqual([`https://bitbucket.org/owner/repo/commits/${hash}`]);
    });

    it('applies url.<base>.insteadOf to the remote URL', async () => {
      await repo.git('config', 'url.git@gitlab.com:.insteadOf', 'work:');
      await repo.git('remote', 'add', 'origin', 'work:group/repo.git');

      expect(await openOnRemote()).toEqual([`https://gitlab.com/group/repo/-/commit/${hash}`]);
    });

    it('offers no link for a remote on an unknown host', async () => {
      await repo.git('remote', 'add', 'origin', 'https://git.example.com/owner/repo.git');
      start(200);
      await session.handle(ready);

      await expect(session.handle({ type: 'openCommitOnRemote', hash })).rejects.toThrow(`No web page for ${hash}`);
      expect([commitLinks(), opened]).toEqual([[], []]);
    });

    it('tells the view when a reload adds or removes the link', async () => {
      start(200);
      await session.handle(ready);

      await repo.git('remote', 'add', 'origin', GITHUB);
      await session.refresh();
      await repo.git('remote', 'set-url', 'origin', 'https://git.example.com/owner/repo.git');
      await session.repositoryChanged();

      expect(commitLinks()).toEqual([
        { type: 'commitLinks', available: true },
        { type: 'commitLinks', available: false },
      ]);
    });

    it('tells a reloaded view again', async () => {
      await repo.git('remote', 'add', 'origin', GITHUB);
      start(200);
      await session.handle(ready);
      await session.handle(ready);

      expect(commitLinks()).toEqual([
        { type: 'commitLinks', available: true },
        { type: 'commitLinks', available: true },
      ]);
    });
  });

  it.each([
    ['a ready from another protocol version', { type: 'ready', protocolVersion: PROTOCOL_VERSION + 1 }],
    ['an unknown message type', { type: 'unknown', protocolVersion: PROTOCOL_VERSION }],
    ['null', null],
    ['an expandCommit whose hash is not an object name', { type: 'expandCommit', hash: '--output=/tmp/x' }],
    ['an expandCommit of neither incoming nor outgoing changes', { type: 'expandCommit', direction: 'sideways' }],
    ['an expandCommit whose parent is not an object name', { type: 'expandCommit', hash: '0'.repeat(40), parent: 'HEAD^2' }],
    ['an openDiff whose hash is not an object name', { type: 'openDiff', hash: 'HEAD', path: 'a.txt', preview: true }],
    ['an openDiff whose preview is not a boolean', { type: 'openDiff', hash: '0'.repeat(40), path: 'a.txt', preview: 'yes' }],
    ['a loadCommitDetails whose hash is not an object name', { type: 'loadCommitDetails', hash: '--output=/tmp/x' }],
    ['a copyHash whose hash is not an object name', { type: 'copyHash', hash: 'HEAD' }],
    ['a startReview whose hash is not an object name', { type: 'startReview', hash: 'HEAD' }],
    ['a startReview whose path is not a string', { type: 'startReview', hash: '0'.repeat(40), path: 1 }],
    ['a copyMessage whose hash is not an object name', { type: 'copyMessage', hash: 'HEAD' }],
    ['an openFile whose hash is not an object name', { type: 'openFile', hash: 'HEAD', path: 'a.txt', at: 'revision' }],
    ['an openFile whose path is not a string', { type: 'openFile', hash: '0'.repeat(40), path: 1, at: 'revision' }],
    ['an openFile at neither a revision nor the working tree', { type: 'openFile', hash: '0'.repeat(40), path: 'a.txt', at: 'HEAD' }],
    ['a revealFile whose hash is not an object name', { type: 'revealFile', hash: 'HEAD', path: 'a.txt' }],
    ['a revealFile whose path is not a string', { type: 'revealFile', hash: '0'.repeat(40) }],
    ['a copyPath whose hash is not an object name', { type: 'copyPath', hash: 'HEAD', path: 'a.txt' }],
    ['a copyPath whose path is not a string', { type: 'copyPath', hash: '0'.repeat(40) }],
    ['an openCommitOnRemote whose hash is not an object name', { type: 'openCommitOnRemote', hash: 'HEAD' }],
    ['a search without a numeric id', { type: 'search', id: '1', text: 'x', matchCase: false, regex: false }],
    ['a search without string text', { type: 'search', id: 1, text: 1, matchCase: false, regex: false }],
    ['a search without a boolean Match Case', { type: 'search', id: 1, text: 'x', matchCase: 'no', regex: false }],
    ['a search without a boolean Regex', { type: 'search', id: 1, text: 'x', matchCase: false, regex: null }],
    ['a search without a boolean graph', { type: 'search', id: 1, text: 'x', matchCase: false, regex: false, allBranches: false, graph: 'yes' }],
    ['the host-only refresh', { type: 'refresh' }],
    ['the host-only repositoryChanged', { type: 'repositoryChanged' }],
  ])('rejects %s', async (_, message) => {
    await repo.commit('only');
    start(200);

    await expect(session.handle(message)).rejects.toThrow('Unsupported webview message');
    expect(messages).toEqual([]);
  });

  describe('lane data', () => {
    async function graphs(): Promise<[string, RowGraph][]> {
      start(200);
      await session.handle(ready);
      const [message] = messages;
      return message?.type === 'rows' ? message.rows.map((row) => ['hash' in row ? row.hash : row.direction, row.graph]) : [];
    }

    it('draws a linear history as one lane from the newest commit to the root', async () => {
      const first = await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');

      expect(await graphs()).toEqual([
        [third, { inputLanes: [], outputLanes: [R], node: 0, nodeColor: R, nodeKind: 'HEAD', curves: [{ kind: 'outOfNode', color: R }] }],
        [
          second,
          {
            inputLanes: [R],
            outputLanes: [R],
            node: 0,
            nodeColor: R,
            nodeKind: 'node',
            curves: [
              { kind: 'intoNode', color: R },
              { kind: 'outOfNode', color: R },
            ],
          },
        ],
        [first, { inputLanes: [R], outputLanes: [], node: 0, nodeColor: R, nodeKind: 'node', curves: [{ kind: 'intoNode', color: R }] }],
      ]);
    });

    it('lists commits in topological order, each merged branch together rather than interleaved by date', async () => {
      const { base, t1, m1, t2, m2, merge } = await interleavedMerge();

      expect((await graphs()).map(([hash]) => hash)).toEqual([merge, t2, t1, m2, m1, base]);
    });

    it('draws a merge as a branch curve into a second lane that rejoins the first at the fork point', async () => {
      const { base, t1, m1, t2, m2, merge } = await interleavedMerge();
      const side = (hash: string): [string, RowGraph] => [
        hash,
        {
          inputLanes: [R, F1],
          outputLanes: [R, F1],
          node: 1,
          nodeColor: F1,
          nodeKind: 'node',
          curves: [
            { kind: 'lane', from: 0, to: 0, color: R },
            { kind: 'intoNode', color: F1 },
            { kind: 'outOfNode', color: F1 },
          ],
        },
      ];
      const main = (hash: string): [string, RowGraph] => [
        hash,
        {
          inputLanes: [R, F1],
          outputLanes: [R, F1],
          node: 0,
          nodeColor: R,
          nodeKind: 'node',
          curves: [
            { kind: 'lane', from: 1, to: 1, color: F1 },
            { kind: 'intoNode', color: R },
            { kind: 'outOfNode', color: R },
          ],
        },
      ];

      expect(await graphs()).toEqual([
        [
          merge,
          {
            inputLanes: [],
            outputLanes: [R, F1],
            node: 0,
            nodeColor: R,
            nodeKind: 'HEAD',
            curves: [
              { kind: 'branch', to: 1, color: F1 },
              { kind: 'outOfNode', color: R },
            ],
          },
        ],
        side(t2),
        side(t1),
        main(m2),
        main(m1),
        [
          base,
          {
            inputLanes: [R, F1],
            outputLanes: [],
            node: 0,
            nodeColor: R,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F1 },
              { kind: 'intoNode', color: R },
            ],
          },
        ],
      ]);
    });

    it('draws an octopus merge with a lane per parent, shifting an outer lane left when an inner one ends', async () => {
      const base = await repo.commit('base');
      await repo.branch('b');
      const m1 = await repo.commit('m1');
      await repo.branch('a');
      await repo.checkout('a');
      const a1 = await repo.commit('a1');
      await repo.checkout('b');
      const b1 = await repo.commit('b1');
      await repo.checkout('main');
      const m2 = await repo.commit('m2');
      const merge = await repo.merge('octopus', 'a', 'b');

      expect(await graphs()).toEqual([
        [
          merge,
          {
            inputLanes: [],
            outputLanes: [R, F1, F2],
            node: 0,
            nodeColor: R,
            nodeKind: 'HEAD',
            curves: [
              { kind: 'branch', to: 1, color: F1 },
              { kind: 'branch', to: 2, color: F2 },
              { kind: 'outOfNode', color: R },
            ],
          },
        ],
        [
          b1,
          {
            inputLanes: [R, F1, F2],
            outputLanes: [R, F1, F2],
            node: 2,
            nodeColor: F2,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 0, to: 0, color: R },
              { kind: 'lane', from: 1, to: 1, color: F1 },
              { kind: 'intoNode', color: F2 },
              { kind: 'outOfNode', color: F2 },
            ],
          },
        ],
        [
          a1,
          {
            inputLanes: [R, F1, F2],
            outputLanes: [R, F1, F2],
            node: 1,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 0, to: 0, color: R },
              { kind: 'lane', from: 2, to: 2, color: F2 },
              { kind: 'intoNode', color: F1 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        [
          m2,
          {
            inputLanes: [R, F1, F2],
            outputLanes: [R, F1, F2],
            node: 0,
            nodeColor: R,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 1, to: 1, color: F1 },
              { kind: 'lane', from: 2, to: 2, color: F2 },
              { kind: 'intoNode', color: R },
              { kind: 'outOfNode', color: R },
            ],
          },
        ],
        [
          m1,
          {
            inputLanes: [R, F1, F2],
            outputLanes: [R, F2],
            node: 0,
            nodeColor: R,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F1 },
              { kind: 'lane', from: 2, to: 1, color: F2 },
              { kind: 'intoNode', color: R },
              { kind: 'outOfNode', color: R },
            ],
          },
        ],
        [
          base,
          {
            inputLanes: [R, F2],
            outputLanes: [],
            node: 0,
            nodeColor: R,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F2 },
              { kind: 'intoNode', color: R },
            ],
          },
        ],
      ]);
    });
  });

  describe('refs', () => {
    // All draws every ref, so each takes its lane colour unless it is the current branch, its upstream or base.
    async function refsByHash(refFilter: RefFilter = 'all'): Promise<[string, readonly CommitRef[]][]> {
      start(200, refFilter);
      await session.handle(ready);
      const [message] = messages;
      return message?.type === 'rows' ? message.rows.filter((row) => 'hash' in row).map((row) => [row.hash, row.refs]) : [];
    }

    it('badges local branches, remote-tracking branches and tags on the commits they point at, in their colour', async () => {
      const base = await repo.commit('base');
      await repo.tag('v0');
      await repo.branch('topic');
      await repo.checkout('topic');
      const t1 = await repo.commit('t1');
      await repo.tag('v1', { message: 'annotated' });
      await repo.checkout('main');
      const m1 = await repo.commit('m1');
      await repo.addRemote('origin');
      await repo.push('origin', 'main', { setUpstream: true });
      const merge = await repo.merge('merge', 'topic');

      expect(await refsByHash()).toEqual([
        [merge, [{ id: 'refs/heads/main', name: 'main', kind: 'head', color: R }]],
        [
          t1,
          [
            { id: 'refs/heads/topic', name: 'topic', kind: 'branch', color: F1 },
            { id: 'refs/tags/v1', name: 'v1', kind: 'tag', color: F1 },
          ],
        ],
        [m1, [{ id: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', color: REMOTE }]],
        [base, [{ id: 'refs/tags/v0', name: 'v0', kind: 'tag', color: REMOTE }]],
      ]);
    });

    it('lists the current branch, then branches, remote branches and tags, each by name', async () => {
      await repo.commit('parent');
      const only = await repo.commit('only');
      await repo.tag('a-tag');
      await repo.addRemote('origin');
      await repo.push('origin', 'main');
      await repo.branch('zeta');
      await repo.branch('alpha');

      expect((await refsByHash())[0]).toEqual([
        only,
        [
          { id: 'refs/heads/main', name: 'main', kind: 'head', color: R },
          { id: 'refs/heads/alpha', name: 'alpha', kind: 'branch', color: R },
          { id: 'refs/heads/zeta', name: 'zeta', kind: 'branch', color: R },
          { id: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', color: R },
          { id: 'refs/tags/a-tag', name: 'a-tag', kind: 'tag', color: R },
        ],
      ]);
    });

    it('badges no remote HEAD, also of a remote whose name has a slash', async () => {
      await repo.commit('parent');
      const only = await repo.commit('only');
      for (const remote of ['origin', 'team/fork']) {
        await repo.addRemote(remote);
        await repo.push(remote, 'main');
        await repo.git('remote', 'set-head', remote, 'main');
      }

      expect((await refsByHash())[0]).toEqual([
        only,
        [
          { id: 'refs/heads/main', name: 'main', kind: 'head', color: R },
          { id: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', color: BASE },
          { id: 'refs/remotes/team/fork/main', name: 'team/fork/main', kind: 'remote', color: R },
        ],
      ]);
    });

    it('keeps a comma inside a ref name', async () => {
      await repo.commit('parent');
      const only = await repo.commit('only');
      await repo.branch('fix,1');

      expect((await refsByHash())[0]).toEqual([
        only,
        [
          { id: 'refs/heads/main', name: 'main', kind: 'head', color: R },
          { id: 'refs/heads/fix,1', name: 'fix,1', kind: 'branch', color: R },
        ],
      ]);
    });

    it('badges no checked-out branch on a detached HEAD', async () => {
      const first = await repo.commit('first');
      await repo.commit('second');
      await repo.checkout(first);

      expect(await refsByHash('auto')).toEqual([[first, []]]);
    });
  });

  describe('refresh', () => {

    function hashes(): [string, string[]][] {
      return messages.flatMap((message): [string, string[]][] =>
        message.type === 'rows' || message.type === 'appendRows'
          ? [[message.type, message.rows.map((row) => ('hash' in row ? row.hash : `${row.direction} ${row.ref}`))]]
          : [],
      );
    }

    it('reloads the history when a commit moves the current branch', async () => {
      const first = await repo.commit('first');
      start(200);
      await session.handle(ready);

      const second = await repo.commit('second');
      await session.repositoryChanged();

      expect(hashes()).toEqual([
        ['rows', [first]],
        ['rows', [second, first]],
      ]);
    });

    it('redraws Auto for the checked-out branch after a branch switch', async () => {
      const base = await repo.commit('base');
      await repo.branch('topic');
      const onMain = await repo.commit('on main');
      await repo.checkout('topic');
      const onTopic = await repo.commit('on topic');
      await repo.checkout('main');
      start(200);
      await session.handle(ready);

      await repo.checkout('topic');
      await session.repositoryChanged();

      expect(hashes()).toEqual([
        ['rows', [onMain, base]],
        ['rows', [onTopic, base]],
      ]);
    });

    it('posts nothing when the repository changes without moving a ref', async () => {
      const only = await repo.commit('only');
      start(200);
      await session.handle(ready);

      await writeFile(join(repo.path, 'untracked.txt'), 'x\n');
      await session.repositoryChanged();

      expect(hashes()).toEqual([['rows', [only]]]);
    });

    it('cancels the ref check when history starts over meanwhile', async () => {
      const first = await repo.commit('first');
      start(200);
      await session.handle(ready);

      const second = await repo.commit('second');
      await Promise.all([session.repositoryChanged(), session.handle(ready)]);

      expect(hashes()).toEqual([
        ['rows', [first]],
        ['rows', [second, first]],
      ]);
    });

    it('reloads as many commits as were loaded, in one page', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      start(1);
      await session.handle(ready);
      await session.handle(nextPage);

      const fourth = await repo.commit('fourth');
      await session.repositoryChanged();
      await session.handle(nextPage);

      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
        ['rows', [fourth, third]],
        ['appendRows', [second]],
      ]);
    });

    it('keeps the loaded depth across a reload that starts before the previous one posts', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');
      start(1);
      await session.handle(ready);
      await session.handle(nextPage);

      await Promise.all([session.refresh(), session.refresh()]);

      expect(hashes()).toEqual([
        ['rows', [third]],
        ['appendRows', [second]],
        ['rows', [third, second]],
      ]);
    });

    it('counts loaded commits, not incoming/outgoing rows, toward the reload depth', async () => {
      await repo.commit('root');
      await repo.addRemote('origin');
      await repo.push('origin', 'main', { setUpstream: true });
      const local = await repo.commit('local');
      start(1);
      await session.handle(ready);

      await session.refresh();

      expect(hashes()).toEqual([
        ['rows', ['outgoing main', local]],
        ['rows', ['outgoing main', local]],
      ]);
    });

    it("keeps the rows when the ref check fails, with git's error until a check succeeds", async () => {
      const only = await repo.commit('only');
      start(200);
      await session.handle(ready);

      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      await session.repositoryChanged();
      await rename(join(repo.path, 'git-away'), join(repo.path, '.git'));
      await session.repositoryChanged();

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError', 'gitError']);
      expect(hashes()).toEqual([['rows', [only]]]);
      expect(gitErrorOver(messages[1])).toEqual([expect.stringMatching(/not a git repository/), false]);
      expect(messages[2]).toEqual({ type: 'gitError' });
    });

    it('checks the refs again on retry after the ref check failed', async () => {
      const first = await repo.commit('first');
      start(200);
      await session.handle(ready);
      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      await session.repositoryChanged();
      await rename(join(repo.path, 'git-away'), join(repo.path, '.git'));

      const second = await repo.commit('second');
      await session.handle(retry);

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError', 'rows', 'gitError']);
      expect(hashes()).toEqual([
        ['rows', [first]],
        ['rows', [second, first]],
      ]);
    });

    it('keeps the rows when a reload fails, and reloads on retry', async () => {
      const only = await repo.commit('only');
      start(200);
      await session.handle(ready);
      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      await session.refresh();
      await rename(join(repo.path, 'git-away'), join(repo.path, '.git'));

      await session.handle(retry);

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError', 'rows', 'gitError']);
      expect(gitErrorOver(messages[1])).toEqual([expect.stringMatching(/not a git repository/), false]);
      expect(hashes()).toEqual([
        ['rows', [only]],
        ['rows', [only]],
      ]);
    });

    it('keeps the error of a failed reload when a later ref check finds the refs unchanged', async () => {
      await repo.commit('first');
      const second = await repo.commit('second');
      await repo.commit('third');
      start(200);
      await session.handle(ready);
      const restore = await repo.hideCommit(second);
      await session.refresh();
      await restore();

      await session.repositoryChanged();

      expect(messages.map((message) => message.type)).toEqual(['rows', 'gitError']);
    });

    it("replaces no rows with git's error when a reload after the noCommits state fails", async () => {
      start(200);
      await session.handle(ready);

      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      await session.refresh();

      expect(messages).toHaveLength(2);
      expect(gitFailure(messages[1])).toMatch(/not a git repository/);
    });

    it('reloads the history on refresh after git failed', async () => {
      const only = await repo.commit('only');
      await rename(join(repo.path, '.git'), join(repo.path, 'git-away'));
      start(200);
      await session.handle(ready);
      await rename(join(repo.path, 'git-away'), join(repo.path, '.git'));

      await session.refresh();

      expect(messages.map((message) => message.type)).toEqual(['emptyState', 'rows']);
      expect(hashes()).toEqual([['rows', [only]]]);
    });

    it('reloads on refresh even when no ref moved', async () => {
      const only = await repo.commit('only');
      start(200);
      await session.handle(ready);

      await session.refresh();

      expect(hashes()).toEqual([
        ['rows', [only]],
        ['rows', [only]],
      ]);
    });
  });

  describe('incoming/outgoing changes', () => {
    function pages(): (readonly HistoryRow[])[] {
      return messages.flatMap((message) => (message.type === 'rows' || message.type === 'appendRows' ? [message.rows] : []));
    }

    function rows(): HistoryRow[] {
      return pages().flat();
    }

    /** Subjects, and `<direction> <ref>` for a changes row. */
    function labels(): string[] {
      return rows().map((row) => ('direction' in row ? `${row.direction} ${row.ref}` : row.subject));
    }

    /** `root` pushed to origin/main as main's upstream. */
    async function tracked(): Promise<void> {
      await repo.commit('root');
      await repo.addRemote('origin');
      await repo.push('origin', 'main', { setUpstream: true });
    }

    it('marks outgoing changes above HEAD when ahead of the upstream', async () => {
      await tracked();
      await repo.commit('local');
      start(200);

      await session.handle(ready);

      expect(labels()).toEqual(['outgoing main', 'local', 'root']);
      expect(rows()[0]?.graph).toEqual({
        inputLanes: [],
        outputLanes: [R],
        node: 0,
        nodeColor: R,
        nodeKind: 'outgoing-changes',
        curves: [{ kind: 'outOfNode', color: R }],
      });
    });

    it('marks incoming changes above the merge base when behind the upstream', async () => {
      await tracked();
      await repo.commit('upstream');
      await repo.push('origin', 'main');
      await repo.git('reset', '--quiet', '--hard', 'HEAD~1');
      start(200);

      await session.handle(ready);

      expect(labels()).toEqual(['upstream', 'incoming origin/main', 'root']);
      expect(rows()[1]?.graph).toEqual({
        inputLanes: [REMOTE],
        outputLanes: [REMOTE],
        node: 0,
        nodeColor: REMOTE,
        nodeKind: 'incoming-changes',
        curves: [
          { kind: 'intoNode', color: REMOTE },
          { kind: 'outOfNode', color: REMOTE },
        ],
      });
    });

    describe('diverged', () => {
      async function diverged(): Promise<void> {
        await tracked();
        await repo.commit('upstream');
        await repo.push('origin', 'main');
        await repo.git('reset', '--quiet', '--hard', 'HEAD~1');
        await repo.commit('local');
      }

      it('marks outgoing changes above HEAD and incoming changes in the upstream lane above the merge base', async () => {
        await diverged();
        start(200);

        await session.handle(ready);

        expect(labels()).toEqual(['outgoing main', 'local', 'upstream', 'incoming origin/main', 'root']);
        expect(rows()[0]?.graph).toMatchObject({ outputLanes: [R], node: 0, nodeColor: R, nodeKind: 'outgoing-changes' });
        expect(rows()[3]?.graph).toEqual({
          inputLanes: [R, REMOTE],
          outputLanes: [R, REMOTE],
          node: 1,
          nodeColor: REMOTE,
          nodeKind: 'incoming-changes',
          curves: [
            { kind: 'lane', from: 0, to: 0, color: R },
            { kind: 'intoNode', color: REMOTE },
            { kind: 'outOfNode', color: REMOTE },
          ],
        });
      });

      it('marks them on pages of one commit like on a single page', async () => {
        await diverged();
        start(200);
        await session.handle(ready);
        const singlePage = rows();
        session.dispose();
        start(1);

        await session.handle(ready);
        while (pages().at(-1)?.length !== 0) {
          await session.handle(nextPage);
        }

        expect(rows()).toEqual(singlePage);
      });

      it('marks only outgoing changes when the upstream is not drawn', async () => {
        await diverged();
        start(200, ['refs/heads/main']);

        await session.handle(ready);

        expect(labels()).toEqual(['outgoing main', 'local', 'root']);
      });

      it('drops the incoming changes row, and nothing else, with incoming changes off', async () => {
        await diverged();
        start(200);
        await session.handle(ready);
        const withoutIncoming = rows().filter((row) => !('direction' in row && row.direction === 'incoming'));
        session.dispose();
        start(200, undefined, { incoming: false, outgoing: true });

        await session.handle(ready);

        expect(labels()).toEqual(['outgoing main', 'local', 'upstream', 'root']);
        expect(rows()).toEqual(withoutIncoming);
      });

      it("drops the outgoing changes row and its lane into HEAD with outgoing changes off", async () => {
        await diverged();
        start(200, undefined, { incoming: true, outgoing: false });

        await session.handle(ready);

        expect(labels()).toEqual(['local', 'upstream', 'incoming origin/main', 'root']);
        expect(rows()[0]?.graph).toEqual({
          inputLanes: [],
          outputLanes: [R],
          node: 0,
          nodeColor: R,
          nodeKind: 'HEAD',
          curves: [{ kind: 'outOfNode', color: R }],
        });
      });

      it('lays out the loaded history again when the shown changes change', async () => {
        await diverged();
        start(200);
        await session.handle(ready);

        await session.showChanges({ incoming: false, outgoing: false });

        expect(messages.filter((message) => message.type === 'rows')).toHaveLength(2);
        expect(labels()).toEqual(['outgoing main', 'local', 'upstream', 'incoming origin/main', 'root', 'local', 'upstream', 'root']);
      });

      it('posts nothing for shown changes set before ready, and lays out the first page with them', async () => {
        await diverged();
        start(200);

        await session.showChanges({ incoming: false, outgoing: false });
        expect(messages).toEqual([]);
        await session.handle(ready);

        expect(labels()).toEqual(['local', 'upstream', 'root']);
      });

      it('marks only incoming changes when the current branch is not drawn, even with HEAD drawn by another branch', async () => {
        await diverged();
        await repo.branch('copy');
        start(200, ['refs/heads/copy', 'refs/remotes/origin/main']);

        await session.handle(ready);

        expect(labels()).toEqual(['local', 'upstream', 'incoming origin/main', 'root']);
      });
    });

    describe('files', () => {
      let root: string;
      let upstream: string;
      let local: string;

      /** origin/main renames, deletes and adds on top of `root`; main, behind it, adds and edits. */
      beforeEach(async () => {
        root = await repo.commit('root', { files: { 'old.txt': 'r\nr\nr\nr\n', 'gone.txt': 'g\n', 'mod.txt': 'a\n' } });
        await repo.addRemote('origin');
        await repo.push('origin', 'main', { setUpstream: true });
        await repo.commit('upstream 1', { renames: { 'old.txt': 'new.txt' } });
        upstream = await repo.commit('upstream 2', { files: { 'gone.txt': null, 'in.txt': 'i\n' } });
        await repo.push('origin', 'main');
        await repo.git('reset', '--quiet', '--hard', root);
        await repo.commit('local 1', { files: { 'out.txt': 'o\n' } });
        local = await repo.commit('local 2', { files: { 'mod.txt': 'b\n' } });
        start(200);
        await session.handle(ready);
        messages.length = 0;
      });

      it('lists the files of the incoming range, merge base to upstream', async () => {
        await session.handle({ type: 'expandCommit', direction: 'incoming' });

        expect(messages).toEqual([
          {
            type: 'commitFiles',
            direction: 'incoming',
            files: [
              { status: 'D', path: 'gone.txt', lines: { added: 0, removed: 1 } },
              { status: 'A', path: 'in.txt', lines: { added: 1, removed: 0 } },
              { status: 'R', oldPath: 'old.txt', path: 'new.txt', lines: { added: 0, removed: 0 } },
            ],
          },
        ]);
      });

      it('lists the files of the outgoing range, merge base to HEAD', async () => {
        await session.handle({ type: 'expandCommit', direction: 'outgoing' });

        expect(messages).toEqual([
          {
            type: 'commitFiles',
            direction: 'outgoing',
            files: [
              { status: 'M', path: 'mod.txt', lines: { added: 1, removed: 1 } },
              { status: 'A', path: 'out.txt', lines: { added: 1, removed: 0 } },
            ],
          },
        ]);
      });

      it('lists the files of the range a commit moved it to', async () => {
        await session.handle({ type: 'expandCommit', direction: 'outgoing' });
        await repo.commit('local 3', { files: { 'more.txt': 'm\n' } });
        await session.repositoryChanged();
        messages.length = 0;

        await session.handle({ type: 'expandCommit', direction: 'outgoing' });

        expect(messages).toEqual([
          {
            type: 'commitFiles',
            direction: 'outgoing',
            files: [expect.objectContaining({ path: 'mod.txt' }), expect.objectContaining({ path: 'more.txt' }), expect.objectContaining({ path: 'out.txt' })],
          },
        ]);
      });

      it('drops the files of a range whose history a reload replaced while reading them', async () => {
        const expanding = session.handle({ type: 'expandCommit', direction: 'outgoing' });
        await Promise.all([expanding, session.refresh()]);

        expect(messages.filter((message) => message.type === 'commitFiles')).toEqual([]);
      });

      it('drops a range asked for while a reload replaces the history reading its refs', async () => {
        const reloading = session.refresh();
        const expanding = session.handle({ type: 'expandCommit', direction: 'outgoing' });
        const replacing = session.refresh();

        await expect(expanding).resolves.toBeUndefined();
        await Promise.all([reloading, replacing]);
        expect(messages.filter((message) => message.type === 'commitFiles')).toEqual([]);
      });

      it('drops a range asked for while git fails the history, which the view shows failed', async () => {
        session.dispose();
        ({ session, messages } = startSession({ repositoryRoot: repo.path, gitPath: join(repo.path, 'no-git'), pageSize: 200 }));
        const loading = session.handle(ready);

        await expect(session.handle({ type: 'expandCommit', direction: 'outgoing' })).resolves.toBeUndefined();
        await loading;
        expect(messages.map((message) => message.type)).toEqual(['emptyState']);
      });

      it('diffs a file of a range between the merge base and the tip, naming the range on the right', async () => {
        await session.handle({ type: 'openDiff', direction: 'incoming', path: 'new.txt', preview: true });

        expect(diffs).toEqual([
          {
            comparison: { commit: upstream, base: root, direction: 'incoming' },
            left: { repositoryRoot: repo.path, revision: root, path: 'old.txt' },
            right: { repositoryRoot: repo.path, revision: upstream, path: 'new.txt', direction: 'incoming', base: root },
            preview: true,
          },
        ]);
      });

      it('names the range on the empty right side of a deleted file', async () => {
        await session.handle({ type: 'openDiff', direction: 'incoming', path: 'gone.txt', preview: true });

        expect(diffs[0]?.right).toEqual({ repositoryRoot: repo.path, path: 'gone.txt', commit: upstream, direction: 'incoming', base: root });
      });

      it("starts the review of a range at the focused file, among the range's files", async () => {
        await session.handle({ type: 'startReview', direction: 'outgoing', path: 'out.txt' });

        expect(reviews).toEqual([
          {
            repositoryRoot: repo.path,
            commit: local,
            base: root,
            direction: 'outgoing',
            files: [expect.objectContaining({ path: 'mod.txt' }), expect.objectContaining({ path: 'out.txt' })],
            index: 1,
          },
        ]);
      });

      it('opens a file of a range as of its tip', async () => {
        await session.handle({ type: 'openFile', direction: 'outgoing', path: 'mod.txt', at: 'revision' });

        expect(shown).toEqual([
          { kind: 'revision', file: { repositoryRoot: repo.path, revision: local, path: 'mod.txt', direction: 'outgoing', base: root } },
        ]);
      });

      it('rejects a path the range does not change', async () => {
        await expect(session.handle({ type: 'copyPath', direction: 'incoming', path: 'out.txt' })).rejects.toThrow(
          'out.txt is not changed by the incoming changes',
        );
        expect(copied).toEqual([]);
      });
    });

    it('marks nothing without an upstream', async () => {
      await repo.commit('root');
      await repo.commit('local');
      start(200);

      await session.handle(ready);

      expect(labels()).toEqual(['local', 'root']);
    });

    it('marks nothing when the upstream shares no history', async () => {
      await repo.commit('unrelated');
      await repo.addRemote('origin');
      await repo.push('origin', 'main');
      await repo.checkout('--orphan=local');
      await repo.commit('local');
      await repo.git('branch', '--quiet', '--set-upstream-to=origin/main');
      start(200);

      await session.handle(ready);

      expect(labels()).toEqual(['local', 'unrelated']);
    });
  });

  describe('comparison', () => {
    describe('of two commits', () => {
      let first: string;
      let second: string;

      /** `second` adds, deletes, renames and modifies against `first`, two commits later. */
      beforeEach(async () => {
        first = await repo.commit('first', { files: { 'mod.txt': 'a\n', 'gone.txt': 'g\n', 'old.txt': 'r\nr\nr\nr\n' } });
        await repo.commit('between', { files: { 'mod.txt': 'b\n' } });
        second = await repo.commit('second', { renames: { 'old.txt': 'new.txt' }, files: { 'gone.txt': null, 'in.txt': 'i\n', 'mod.txt': 'c\n' } });
        start(200);
      });

      it('lists the files between them, left to right', async () => {
        await session.handle({ type: 'selectForCompare', hash: first });
        await session.handle({ type: 'compareWithSelected', hash: second });
        messages.length = 0;

        await session.handle({ type: 'expandCommit', left: first, right: second });

        expect(messages).toEqual([
          {
            type: 'commitFiles',
            left: first,
            right: second,
            files: [
              { status: 'D', path: 'gone.txt', lines: { added: 0, removed: 1 } },
              { status: 'A', path: 'in.txt', lines: { added: 1, removed: 0 } },
              { status: 'M', path: 'mod.txt', lines: { added: 1, removed: 1 } },
              { status: 'R', oldPath: 'old.txt', path: 'new.txt', lines: { added: 0, removed: 0 } },
            ],
          },
        ]);
      });

      it('marks the commit selected for compare, and clears the mark once compared', async () => {
        await session.handle({ type: 'selectForCompare', hash: first });
        await session.handle({ type: 'compareWithSelected', hash: second });

        expect(messages).toEqual([
          { type: 'compareSelection', hash: first },
          { type: 'comparison', row: { left: first, right: second, leftSubject: 'first', rightSubject: 'second' } },
          { type: 'compareSelection' },
        ]);
      });

      it('puts the ancestor left when it is picked second', async () => {
        await session.handle({ type: 'selectForCompare', hash: second });

        await session.handle({ type: 'compareWithSelected', hash: first });

        expect(messages).toContainEqual({ type: 'comparison', row: { left: first, right: second, leftSubject: 'first', rightSubject: 'second' } });
      });

      it('puts the commit picked first left when neither is an ancestor of the other', async () => {
        await repo.checkout('--orphan=other');
        const unrelated = await repo.commit('unrelated', { files: { 'u.txt': 'u\n' } });
        await session.handle({ type: 'selectForCompare', hash: second });

        await session.handle({ type: 'compareWithSelected', hash: unrelated });

        expect(messages).toContainEqual({ type: 'comparison', row: { left: second, right: unrelated, leftSubject: 'second', rightSubject: 'unrelated' } });
      });

      it('compares nothing without a commit selected for compare', async () => {
        await expect(session.handle({ type: 'compareWithSelected', hash: second })).rejects.toThrow('No commit is selected for compare');
        expect(messages).toEqual([]);
      });

      it('compares nothing, and keeps the mark, when compared with the selected commit itself', async () => {
        await session.handle({ type: 'selectForCompare', hash: first });

        await session.handle({ type: 'compareWithSelected', hash: first });

        expect(messages).toEqual([{ type: 'compareSelection', hash: first }]);
      });

      it('clears the mark when a ref moves', async () => {
        await session.handle(ready);
        await session.handle({ type: 'selectForCompare', hash: first });
        messages.length = 0;
        await repo.commit('third');

        await session.repositoryChanged();

        expect(messages[0]).toEqual({ type: 'compareSelection' });
      });

      it('diffs a file between the sides, naming the comparison on the right', async () => {
        await session.handle({ type: 'openDiff', left: first, right: second, path: 'new.txt', preview: true });

        expect(diffs).toEqual([
          {
            comparison: { commit: second, base: first, direction: 'comparison' },
            left: { repositoryRoot: repo.path, revision: first, path: 'old.txt' },
            right: { repositoryRoot: repo.path, revision: second, path: 'new.txt', direction: 'comparison', base: first },
            preview: true,
          },
        ]);
      });

      it('starts the review at the focused file, among the files between the sides', async () => {
        await session.handle({ type: 'startReview', left: first, right: second, path: 'mod.txt' });

        expect(reviews).toEqual([
          {
            repositoryRoot: repo.path,
            commit: second,
            base: first,
            direction: 'comparison',
            files: [
              expect.objectContaining({ path: 'gone.txt' }),
              expect.objectContaining({ path: 'in.txt' }),
              expect.objectContaining({ path: 'mod.txt' }),
              expect.objectContaining({ path: 'new.txt' }),
            ],
            index: 2,
          },
        ]);
      });

      it('rejects a path the comparison does not change', async () => {
        await expect(session.handle({ type: 'copyPath', left: first, right: second, path: 'untouched.txt' })).rejects.toThrow(
          'untouched.txt is not changed by the comparison',
        );
      });

      it('rejects a right side that is not an object name', async () => {
        await expect(session.handle({ type: 'expandCommit', left: first, right: 'HEAD' })).rejects.toThrow('Unsupported webview message');
      });

      it('shows the review file of a comparison by its sides', () => {
        session.showReviewPosition({ repositoryRoot: repo.path, commit: second, base: first, direction: 'comparison', path: 'mod.txt' });

        expect(messages).toEqual([{ type: 'reviewFile', file: { left: first, right: second, path: 'mod.txt' } }]);
      });

      it('replaces the comparison with a new one, which a ref filter change keeps', async () => {
        await session.handle(ready);
        await session.handle({ type: 'selectForCompare', hash: first });
        await session.handle({ type: 'compareWithSelected', hash: second });
        await session.handle({ type: 'compareWithWorkingTree', hash: first });
        await session.handle({ type: 'setRefFilter', filter: 'all' });
        messages.length = 0;

        await session.handle(ready);

        expect(messages.filter((message) => message.type === 'comparison')).toEqual([{ type: 'comparison', row: { left: first, leftSubject: 'first' } }]);
      });

      it('keeps the comparison through Refresh', async () => {
        await session.handle(ready);
        await session.handle({ type: 'compareWithWorkingTree', hash: first });

        await session.refresh();
        messages.length = 0;
        await session.handle(ready);

        expect(messages.filter((message) => message.type === 'comparison')).toEqual([{ type: 'comparison', row: { left: first, leftSubject: 'first' } }]);
      });

      it('keeps the comparison through a fetch that moves a remote-tracking ref', async () => {
        await repo.addRemote('origin');
        await repo.push('origin', 'main');
        await repo.git('update-ref', 'refs/remotes/origin/main', first);
        await session.handle(ready);
        await session.handle({ type: 'compareWithWorkingTree', hash: first });
        await repo.git('fetch', '--quiet', 'origin');

        await session.repositoryChanged();
        expect(messages.at(-1)).toMatchObject({ type: 'rows' });
        messages.length = 0;
        await session.handle(ready);

        expect(messages.filter((message) => message.type === 'comparison')).toEqual([{ type: 'comparison', row: { left: first, leftSubject: 'first' } }]);
      });

      it('closes the comparison', async () => {
        await session.handle({ type: 'compareWithWorkingTree', hash: first });
        await session.handle({ type: 'closeComparison' });
        messages.length = 0;

        await session.handle(ready);

        expect(messages.filter((message) => message.type === 'comparison')).toEqual([]);
      });
    });

    describe('with the working tree', () => {
      let head: string;

      /** HEAD tracks `mod.txt`, `del.txt` and a `.gitignore` of `*.log`. */
      beforeEach(async () => {
        head = await repo.commit('head', { files: { 'mod.txt': 'a\n', 'del.txt': 'd\n', '.gitignore': '*.log\n' } });
        start(200);
        await session.handle({ type: 'compareWithWorkingTree', hash: head });
      });

      it('names the commit and the working tree', () => {
        expect(messages).toEqual([{ type: 'comparison', row: { left: head, leftSubject: 'head' } }]);
      });

      it('lists a modified tracked file, an untracked file as added and no ignored file', async () => {
        await writeFile(join(repo.path, 'mod.txt'), 'b\n');
        await writeFile(join(repo.path, 'new.txt'), 'n\n');
        await writeFile(join(repo.path, 'debug.log'), 'ignored\n');
        await unlink(join(repo.path, 'del.txt'));
        messages.length = 0;

        await session.handle({ type: 'expandCommit', left: head });

        expect(messages).toEqual([
          {
            type: 'commitFiles',
            left: head,
            files: [
              { status: 'D', path: 'del.txt', lines: { added: 0, removed: 1 } },
              { status: 'M', path: 'mod.txt', lines: { added: 1, removed: 1 } },
              { status: 'A', path: 'new.txt' },
            ],
          },
        ]);
      });

      it('lists a file removed from the index but kept on disk as modified', async () => {
        await repo.git('rm', '--cached', '-q', 'mod.txt');
        messages.length = 0;

        await session.handle({ type: 'expandCommit', left: head });

        expect(messages).toEqual([{ type: 'commitFiles', left: head, files: [{ status: 'M', path: 'mod.txt' }] }]);
      });

      it('lists the files again after a file changes on disk', async () => {
        await writeFile(join(repo.path, 'mod.txt'), 'b\n');
        await session.handle({ type: 'expandCommit', left: head });
        await writeFile(join(repo.path, 'new.txt'), 'n\n');
        messages.length = 0;

        await session.repositoryChanged();

        expect(messages).toEqual([
          { type: 'commitFiles', left: head, files: [expect.objectContaining({ path: 'mod.txt' }), { status: 'A', path: 'new.txt' }] },
        ]);
      });

      it('lists the files again on Refresh, without a repository change', async () => {
        await session.handle({ type: 'expandCommit', left: head });
        await writeFile(join(repo.path, 'new.txt'), 'n\n');
        messages.length = 0;

        await session.refresh();

        expect(messages.filter((message) => message.type === 'commitFiles')).toEqual([{ type: 'commitFiles', left: head, files: [{ status: 'A', path: 'new.txt' }] }]);
      });

      it('lists the files anew once compared again, without a repository change', async () => {
        await session.handle({ type: 'expandCommit', left: head });
        await writeFile(join(repo.path, 'new.txt'), 'n\n');
        await session.handle({ type: 'compareWithWorkingTree', hash: head });
        messages.length = 0;

        await session.handle({ type: 'expandCommit', left: head });

        expect(messages).toEqual([{ type: 'commitFiles', left: head, files: [{ status: 'A', path: 'new.txt' }] }]);
      });

      it('posts nothing on a repository change that leaves the files as listed', async () => {
        await session.handle({ type: 'expandCommit', left: head });
        messages.length = 0;

        await session.repositoryChanged();

        expect(messages).toEqual([]);
      });

      it('lists nothing on a repository change before the view lists the files', async () => {
        await writeFile(join(repo.path, 'new.txt'), 'n\n');
        messages.length = 0;

        await session.repositoryChanged();

        expect(messages).toEqual([]);
      });

      it('diffs a file against the working-tree file, naming the comparison on the left', async () => {
        await writeFile(join(repo.path, 'mod.txt'), 'b\n');

        await session.handle({ type: 'openDiff', left: head, path: 'mod.txt', preview: true });

        expect(diffs).toEqual([
          {
            comparison: { base: head, direction: 'comparison' },
            left: { repositoryRoot: repo.path, revision: head, path: 'mod.txt', direction: 'comparison', base: head, workingTree: true },
            right: { absolutePath: join(repo.path, 'mod.txt') },
            preview: true,
          },
        ]);
      });

      it('diffs a deleted file against an empty right side that names the comparison', async () => {
        await unlink(join(repo.path, 'del.txt'));

        await session.handle({ type: 'openDiff', left: head, path: 'del.txt', preview: true });

        expect(diffs[0]?.right).toEqual({ repositoryRoot: repo.path, path: 'del.txt', direction: 'comparison', base: head, workingTree: true });
      });

      it('opens a file at the working-tree side', async () => {
        await writeFile(join(repo.path, 'mod.txt'), 'b\n');

        await session.handle({ type: 'openFile', left: head, path: 'mod.txt', at: 'revision' });

        expect(shown).toEqual([{ kind: 'workingTree', path: join(repo.path, 'mod.txt'), reveal: false }]);
      });

      it("reads a clicked diff's files back from its left side, as F7 in it steps through them", async () => {
        await writeFile(join(repo.path, 'mod.txt'), 'b\n');
        await session.handle({ type: 'openDiff', left: head, path: 'mod.txt', preview: true });
        const left = diffs[0]?.left;

        const comparison = left === undefined ? undefined : shownComparison(left);
        const files = comparison === undefined ? undefined : await readShownFiles('git', repo.path, comparison, new AbortController().signal);

        expect(files).toEqual({ base: head, direction: 'comparison', files: [expect.objectContaining({ path: 'mod.txt' })] });
      });

      it('shows the review file of a comparison with the working tree by its left side', () => {
        messages.length = 0;

        session.showReviewPosition({ repositoryRoot: repo.path, base: head, direction: 'comparison', path: 'mod.txt' });

        expect(messages).toEqual([{ type: 'reviewFile', file: { left: head, path: 'mod.txt' } }]);
      });
    });
  });
});
