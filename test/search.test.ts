import { writeFileSync } from 'node:fs';
import { chmod, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphSession } from '../src/core/graphSession';
import { REGEX_BATCH_TIMEOUT_MS } from '../src/core/regexMatcher';
import {
  GraphColor,
  PROTOCOL_VERSION,
  type CommitRow,
  type HostMessage,
  type JumpToMatchMessage,
  type RefFilter,
  type SearchGraphMessage,
  type SearchMessage,
  type SearchResultsMessage,
} from '../src/protocol';
import { FIXTURE_EPOCH_SECONDS, FixtureRepo } from './fixture';
import { startSession } from './session';

type Toggles = Partial<Pick<SearchMessage, 'matchCase' | 'regex' | 'allBranches' | 'graph'>>;

const plainAuthor = { name: 'Plain', email: 'plain@example.com' };

describe('GraphSession search', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];
  let lastSearchId = 0;

  function start(
    options: { pageSize?: number; maxBatchCommits?: number; refFilter?: RefFilter; gitPath?: string; onPost?: (message: HostMessage) => void } = {},
  ): void {
    ({ session, messages } = startSession(
      {
        repositoryRoot: repo.path,
        gitPath: options.gitPath ?? 'git',
        pageSize: options.pageSize ?? 200,
        maxBatchCommits: options.maxBatchCommits,
        refFilter: options.refFilter,
      },
      options.onPost,
    ));
  }

  function searchMessage(text: string, toggles: Toggles = {}): SearchMessage {
    return { type: 'search', id: ++lastSearchId, text, matchCase: false, regex: false, allBranches: false, graph: false, ...toggles };
  }

  function resultsOf(id: number): SearchResultsMessage[] {
    return messages.filter((m): m is SearchResultsMessage => m.type === 'searchResults' && m.id === id);
  }

  function errorMessage(results: SearchResultsMessage | undefined): string | undefined {
    const error = results?.error;
    return error !== undefined && 'message' in error ? error.message : undefined;
  }

  /** The results of a search that completed without error. */
  async function completed(text: string, toggles: Toggles): Promise<SearchResultsMessage[]> {
    const message = searchMessage(text, toggles);
    await session.handle(message);
    const results = resultsOf(message.id);
    expect(results.at(-1)).toMatchObject({ done: true });
    expect(results.filter((r) => r.error !== undefined)).toEqual([]);
    return results;
  }

  /** Subjects of a completed search's matches. */
  async function found(text: string, toggles: Toggles = {}): Promise<string[]> {
    return (await completed(text, toggles)).flatMap((r) => r.rows.map((row) => row.subject));
  }

  /** A git running the sh `script`, in which `wait_gate` blocks until `open`: a slow git, paused where the test says. */
  async function gatedGit(script: string): Promise<{ readonly path: string; readonly open: () => void }> {
    const path = join(repo.path, '.git', 'gated-git');
    const gate = join(repo.path, '.git', 'gate');
    await writeFile(path, `#!/bin/sh\nwait_gate() { while [ ! -e '${gate}' ]; do sleep 0.01; done; }\n${script}\n`);
    await chmod(path, 0o755);
    return {
      path,
      open: () => {
        writeFileSync(gate, '');
      },
    };
  }

  /** Real git; a pickaxe `log` keeps running after its output until the gate opens. */
  const slowPickaxe = 'git "$@" || exit\ncase " $* " in *" -S"*) wait_gate ;; esac';

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    session.dispose();
    vi.unstubAllEnvs();
    await repo.dispose();
  });

  it('matches free text against hash prefix, subject, body, author and committer', async () => {
    const plain = await repo.commit('plain', { author: plainAuthor });
    await repo.commit('needle in subject', { author: plainAuthor });
    await repo.commit('in body', { author: plainAuthor, body: 'a needle here' });
    await repo.commit('by author email', { author: { name: 'Nee Dle', email: 'needle@example.com' }, committer: plainAuthor });
    await repo.commit('by committer', { author: plainAuthor, committer: { name: 'Needle', email: 'c@example.com' } });
    start();

    expect(await found('needle')).toEqual(['by committer', 'by author email', 'in body', 'needle in subject']);
    expect(await found(plain.slice(0, 7))).toEqual(['plain']);
    expect(await found(plain.slice(1, 8))).toEqual([]);
  });

  it('posts a match with its subject, author name, author date and refs, coloured and ordered as on a graph row but for lane colours', async () => {
    const hash = await repo.commit('needle', { author: plainAuthor });
    await repo.tag('v1');
    await repo.branch('aside');
    start();
    const message = searchMessage('needle');

    await session.handle(message);

    expect(resultsOf(message.id).flatMap((r) => r.rows)).toEqual([
      {
        hash,
        subject: 'needle',
        refs: [
          { id: 'refs/heads/main', name: 'main', kind: 'head', color: GraphColor.historyItemRef },
          { id: 'refs/heads/aside', name: 'aside', kind: 'branch' },
          { id: 'refs/tags/v1', name: 'v1', kind: 'tag' },
        ],
        author: 'Plain',
        authorDate: FIXTURE_EPOCH_SECONDS * 1000,
      },
    ]);
  });

  it('matches each prefix against its own field only', async () => {
    const inSubject = await repo.commit('needle in subject', { author: plainAuthor });
    await repo.commit('in body', { author: plainAuthor, body: 'needle' });
    await repo.commit('by author', { author: { name: 'Needle', email: 'a@example.com' }, committer: plainAuthor });
    await repo.commit('by committer email', { author: plainAuthor, committer: { name: 'C', email: 'needle@example.com' } });
    start();

    expect(await found('msg:needle')).toEqual(['in body', 'needle in subject']);
    expect(await found('author:needle')).toEqual(['by author']);
    expect(await found('committer:needle')).toEqual(['by committer email']);
    expect(await found(`hash:${inSubject.slice(0, 7)}`)).toEqual(['needle in subject']);
    expect(await found('hash:needle')).toEqual([]);
  });

  it('ANDs terms', async () => {
    const ada = { name: 'Ada', email: 'ada@example.com' };
    await repo.commit('fix parser', { author: ada });
    await repo.commit('fix lexer', { author: ada });
    await repo.commit('add parser', { author: { name: 'Bob', email: 'bob@example.com' } });
    start();

    expect(await found('parser fix')).toEqual(['fix parser']);
    expect(await found('parser author:ada')).toEqual(['fix parser']);
  });

  it('ignores case unless Match Case is on, and always in hash prefixes', async () => {
    const fixBug = await repo.commit('Fix bug');
    await repo.commit('fix typo');
    start();

    expect(await found('FIX')).toEqual(['fix typo', 'Fix bug']);
    expect(await found('Fix', { matchCase: true })).toEqual(['Fix bug']);
    expect(await found(`hash:${fixBug.toUpperCase()}`, { matchCase: true })).toEqual(['Fix bug']);
  });

  it('treats terms as regular expressions when Regex is on, honouring Match Case', async () => {
    await repo.commit('fix #12', { body: 'ends with needle' });
    await repo.commit('fix it');
    start();

    expect(await found('fix #\\d+')).toEqual([]);
    expect(await found('fix #\\d+', { regex: true })).toEqual(['fix #12']);
    expect(await found('^FIX', { regex: true })).toEqual(['fix it', 'fix #12']);
    expect(await found('^FIX', { regex: true, matchCase: true })).toEqual([]);
    expect(await found('msg:needle$', { regex: true })).toEqual(['fix #12']);
  });

  it('anchors a regular expression to the hash start, ignoring case', async () => {
    const hash = await repo.commit('only');
    start();

    expect(await found(`hash:${hash.toUpperCase()}`, { regex: true, matchCase: true })).toEqual(['only']);
    expect(await found(`hash:z|${hash.slice(1, 8)}`, { regex: true })).toEqual([]);
  });

  it('reports an invalid regular expression as the search error', async () => {
    await repo.commit('only');
    start();
    const message = searchMessage('fix(', { regex: true });

    await session.handle(message);

    const results = resultsOf(message.id);
    expect(results).toMatchObject([{ rows: [], done: true }]);
    expect(errorMessage(results[0])).toMatch(/^Invalid regular expression: /);
  });

  describe('with a regular expression that backtracks for minutes', () => {
    const slowSubject = `${'a'.repeat(30)}!`;
    const slowPattern = '(a+)+$';

    beforeEach(async () => {
      await repo.commit(slowSubject);
      start();
    });

    it('ends the search with the timeout as the search error, then answers the next search', async () => {
      const message = searchMessage(slowPattern, { regex: true });

      await session.handle(message);

      expect(resultsOf(message.id).at(-1)).toEqual({
        type: 'searchResults',
        id: message.id,
        rows: [],
        done: true,
        error: { regexTooSlow: true },
        canSearchAllBranches: false,
      });
      expect(await found('a+!', { regex: true })).toEqual([slowSubject]);
    });

    it('stops matching once the next search supersedes it', async () => {
      const first = searchMessage(slowPattern, { regex: true });
      const started = performance.now();
      const searching = session.handle(first);
      // Long enough for git to print the commit and the worker to start matching it.
      await setTimeout(500);

      expect(await found('a+!', { regex: true })).toEqual([slowSubject]);
      await searching;

      expect(performance.now() - started).toBeLessThan(REGEX_BATCH_TIMEOUT_MS);
      expect(resultsOf(first.id)).toEqual([{ type: 'searchResults', id: first.id, rows: [], done: false, canSearchAllBranches: false }]);
    });
  });

  it('finds commits beyond the loaded pages', async () => {
    await repo.commit('oldest');
    await repo.commit('middle');
    await repo.commit('newest');
    start({ pageSize: 1 });
    await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

    expect(await found('oldest')).toEqual(['oldest']);
  });

  it('searches the history of the refs the ref filter draws', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('needle on other');
    await repo.checkout('main');
    start();
    expect(await found('needle')).toEqual([]);

    session.dispose();
    start({ refFilter: 'all' });
    expect(await found('needle')).toEqual(['needle on other']);
  });

  /** Distinct across a completed search's messages, whose count follows git's output chunks. */
  async function distinctAllBranchesFlags(text: string, toggles: Toggles = {}): Promise<boolean[]> {
    return [...new Set((await completed(text, toggles)).map((r) => r.canSearchAllBranches))];
  }

  it.each<{ readonly filter: RefFilter; readonly flag: boolean }>([
    { filter: 'auto', flag: true },
    { filter: ['refs/heads/main'], flag: true },
    { filter: 'all', flag: false },
    { filter: ['refs/heads/main', 'refs/heads/other', 'refs/tags/v1'], flag: false },
  ])('flags "search all branches" iff the ref filter $filter is narrower than All', async ({ filter, flag }) => {
    await repo.commit('needle');
    await repo.tag('v1');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('on other');
    await repo.checkout('main');
    start({ refFilter: filter });

    expect(await distinctAllBranchesFlags('needle')).toEqual([flag]);
  });

  it('flags no "search all branches" when Auto draws every ref', async () => {
    await repo.commit('needle');
    start();

    expect(await distinctAllBranchesFlags('needle')).toEqual([false]);
  });

  it('flags no "search all branches" when the refs outside the ref filter hold no commit it lacks', async () => {
    await repo.commit('needle');
    await repo.tag('v1');
    await repo.branch('merged');
    await repo.checkout('merged');
    await repo.commit('on merged');
    await repo.checkout('main');
    await repo.merge('merge', 'merged');
    start();

    expect(await distinctAllBranchesFlags('needle')).toEqual([false]);
  });

  it('searches all branches when asked, and flags no broader search', async () => {
    await repo.commit('root');
    await repo.branch('other');
    await repo.checkout('other');
    await repo.commit('needle on other');
    await repo.checkout('main');
    await repo.commit('needle on main');
    start({ refFilter: ['refs/heads/main'] });

    expect(await found('needle', { allBranches: true })).toEqual(['needle on main', 'needle on other']);
    expect(await distinctAllBranchesFlags('needle', { allBranches: true })).toEqual([false]);
  });

  it('keeps a detached HEAD, which is no branch, in a search of all branches', async () => {
    await repo.commit('root');
    await repo.checkout('--detach');
    await repo.commit('needle on detached HEAD');
    start();

    expect(await found('needle', { allBranches: true })).toEqual(['needle on detached HEAD']);
  });

  it('flags "search all branches" for, and searches, a detached HEAD outside the picked refs', async () => {
    await repo.commit('root');
    await repo.checkout('--detach');
    await repo.commit('needle on detached HEAD');
    start({ refFilter: ['refs/heads/main'] });

    expect(await distinctAllBranchesFlags('needle')).toEqual([true]);
    expect(await found('needle', { allBranches: true })).toEqual(['needle on detached HEAD']);
  });

  it('searches nothing on an unborn branch', async () => {
    start();

    expect(await found('needle')).toEqual([]);
  });

  it('posts the matches of each page of history as git streams them, after a running state', async () => {
    await repo.commit('match one');
    await repo.commit('match two');
    await repo.commit('other');
    await repo.commit('match three');
    start({ pageSize: 1 });
    const message = searchMessage('match');

    await session.handle(message);

    expect(resultsOf(message.id).map(({ rows, done }) => ({ subjects: rows.map((r) => r.subject), done }))).toEqual([
      { subjects: [], done: false },
      { subjects: ['match three'], done: false },
      { subjects: ['match two'], done: false },
      { subjects: ['match one'], done: false },
      { subjects: [], done: true },
    ]);
  });

  it('drops a search superseded by the next one', async () => {
    await repo.commit('needle');
    start();
    const first = searchMessage('needle');
    const second = searchMessage('needle');

    await Promise.all([session.handle(first), session.handle(second)]);

    expect(resultsOf(first.id)).toEqual([]);
    expect(resultsOf(second.id).at(-1)).toMatchObject({ done: true });
  });

  it('posts no more matches of a search superseded while it streams', async () => {
    await repo.commit('match one');
    await repo.commit('match two');
    const first = searchMessage('match');
    const second = searchMessage('match');
    let superseding: Promise<void> | undefined;
    start({
      pageSize: 1,
      onPost: (message) => {
        if (message.type === 'searchResults' && message.id === first.id && message.rows.length > 0) {
          superseding ??= session.handle(second);
        }
      },
    });

    await session.handle(first);
    await superseding;

    expect(resultsOf(first.id).map((r) => r.rows.map((row) => row.subject))).toEqual([[], ['match two']]);
    expect(resultsOf(second.id).flatMap((r) => r.rows.map((row) => row.subject))).toEqual(['match two', 'match one']);
  });

  it('finds the commits that changed a path, a file or a directory', async () => {
    await repo.commit('add a', { files: { 'src/a.ts': '1' } });
    await repo.commit('add b', { files: { 'src/b.ts': '1' } });
    await repo.commit('docs', { files: { 'README.md': '1' } });
    await repo.commit('change a', { files: { 'src/a.ts': '2' } });
    start();

    expect(await found('path:src/a.ts')).toEqual(['change a', 'add a']);
    expect(await found('path:src')).toEqual(['change a', 'add b', 'add a']);
  });

  it('finds a path change on every branch, but not the merges that bring changes in', async () => {
    await repo.commit('root', { files: { 'd/f': '1', 'd/g': '1' } });
    await repo.branch('alike');
    await repo.branch('other');
    await repo.commit('main changes f', { files: { 'd/f': '2' } });
    await repo.checkout('alike');
    await repo.commit('alike changes f', { files: { 'd/f': '2' } });
    await repo.checkout('main');
    await repo.merge('merge alike', 'alike');
    await repo.checkout('other');
    await repo.commit('other changes g', { files: { 'd/g': '2' } });
    await repo.checkout('main');
    await repo.merge('merge other', 'other');
    start();

    expect(await found('path:d')).toEqual(['other changes g', 'alike changes f', 'main changes f', 'root']);
  });

  it('finds the commits that added or removed code', async () => {
    await repo.commit('add', { files: { f: 'let needle = 1;\n' } });
    await repo.commit('unrelated', { files: { g: 'x' } });
    await repo.commit('remove', { files: { f: '' } });
    start();

    expect(await found('code:needle')).toEqual(['remove', 'add']);
  });

  it('matches code as Match Case and Regex say', async () => {
    await repo.commit('add', { files: { f: 'let Needle = 1;\n' } });
    start();

    expect(await found('code:needle')).toEqual(['add']);
    expect(await found('code:needle', { matchCase: true })).toEqual([]);
    expect(await found('code:Ne+dle')).toEqual([]);
    expect(await found('code:ne+dle', { regex: true })).toEqual(['add']);
    expect(await found('code:ne+dle', { regex: true, matchCase: true })).toEqual([]);
  });

  it('finds the commits in a date window, a bare date starting at midnight', async () => {
    vi.stubEnv('TZ', 'UTC');
    await repo.commit('june 1 late', { date: new Date('2023-06-01T23:59:00Z') });
    await repo.commit('june 2 early', { date: new Date('2023-06-02T00:01:00Z') });
    await repo.commit('june 3', { date: new Date('2023-06-03T12:00:00Z') });
    start();

    expect(await found('after:2023-06-02')).toEqual(['june 3', 'june 2 early']);
    expect(await found('before:2023-06-02')).toEqual(['june 1 late']);
    expect(await found('after:2023-06-02 before:2023-06-03')).toEqual(['june 2 early']);
    expect(await found('before:"2023-06-02 00:02"')).toEqual(['june 2 early', 'june 1 late']);
  });

  it('ANDs path, code and date terms with each other and with text terms', async () => {
    await repo.commit('fix parser', { files: { 'src/p.ts': 'needle' }, date: new Date('2023-06-01T12:00:00Z') });
    await repo.commit('fix docs', { files: { 'docs/p.md': 'needle' }, date: new Date('2023-06-02T12:00:00Z') });
    await repo.commit('add parser', { files: { 'src/q.ts': 'needle' }, date: new Date('2023-06-03T12:00:00Z') });
    await repo.commit('fix parser again', { files: { 'src/p.ts': 'needle needle' }, date: new Date('2023-06-04T12:00:00Z') });
    start();

    expect(await found('path:src/ fix')).toEqual(['fix parser again', 'fix parser']);
    expect(await found('code:needle fix')).toEqual(['fix parser again', 'fix docs', 'fix parser']);
    expect(await found('code:needle path:src/ after:2023-06-02 fix')).toEqual(['fix parser again']);
  });

  it('reports a prefix git takes once, given twice, as the search error', async () => {
    start();
    const message = searchMessage('path:a fix path:b');

    await session.handle(message);

    expect(resultsOf(message.id)).toEqual([
      { type: 'searchResults', id: message.id, rows: [], done: true, error: { repeatedPrefix: 'path' }, canSearchAllBranches: false },
    ]);
  });

  it('posts code: matches while git is still searching', async () => {
    await repo.commit('add', { files: { f: 'needle' } });
    const git = await gatedGit(slowPickaxe);
    start({
      gitPath: git.path,
      onPost: (message) => {
        if (message.type === 'searchResults' && message.rows.length > 0) {
          git.open();
        }
      },
    });

    expect(await found('code:needle')).toEqual(['add']);
  });

  it('keeps a commit whole when git pauses in the middle of its output', async () => {
    await repo.commit('only');
    const record = (hash: string, subject: string): string[] => [hash, subject, '', 'A <a@x>', 'A <a@x>', '', 'A', '0'];
    const fields = [...record('a'.repeat(40), 'needle one'), ...record('b'.repeat(40), 'needle two')];
    const part = (from: number, to?: number): string => fields.slice(from, to).map((field) => `${field}\0`).join('');
    const head = join(repo.path, '.git', 'log-head');
    const tail = join(repo.path, '.git', 'log-tail');
    await writeFile(head, part(0, 10));
    await writeFile(tail, part(10));
    const git = await gatedGit(`[ "$1" = log ] || exec git "$@"\ncat '${head}'\nwait_gate\ncat '${tail}'`);
    start({
      gitPath: git.path,
      onPost: (message) => {
        if (message.type === 'searchResults' && message.rows.length > 0) {
          git.open();
        }
      },
    });

    expect(await found('needle')).toEqual(['needle one', 'needle two']);
  });

  it('kills a running code: search when the query changes', async () => {
    await repo.commit('add needle', { files: { f: 'needle' } });
    const git = await gatedGit(slowPickaxe);
    const first = searchMessage('code:needle');
    const second = searchMessage('needle');
    let superseding: Promise<void> | undefined;
    start({
      gitPath: git.path,
      onPost: (message) => {
        if (message.type === 'searchResults' && message.id === first.id && message.rows.length > 0) {
          superseding ??= session.handle(second);
        }
      },
    });

    // The gate never opens: this resolves only once git is killed.
    await session.handle(first);
    await superseding;

    expect(resultsOf(first.id).map((r) => r.done)).toEqual([false, false]);
    expect(resultsOf(second.id).at(-1)).toMatchObject({ done: true });
  });

  it('answers a query without terms as done, without running git', async () => {
    start();
    const message = searchMessage('author: ');

    await session.handle(message);

    expect(resultsOf(message.id)).toEqual([{ type: 'searchResults', id: message.id, rows: [], done: true, canSearchAllBranches: false }]);
  });

  it('reports a git failure as the search error and rejects', async () => {
    await repo.commit('needle');
    await rm(join(repo.path, '.git'), { recursive: true });
    start();
    const message = searchMessage('needle');

    await expect(session.handle(message)).rejects.toThrow(/^git [a-z-]+ exited with code 128: /);
    const last = resultsOf(message.id).at(-1);
    expect(last).toMatchObject({ rows: [], done: true });
    expect(errorMessage(last)).toMatch(/^git [a-z-]+ exited with code 128: /);
  });

  it('drops a search cancelled by dispose', async () => {
    await repo.commit('needle');
    start();
    const message = searchMessage('needle');

    const searching = session.handle(message);
    session.dispose();
    await searching;

    expect(resultsOf(message.id)).toEqual([]);
  });

  describe('Highlight mode', () => {
    /** Graph order: what `rows` and `appendRows` posted so far. */
    function graphSubjects(): string[] {
      return messages.flatMap((m) => (m.type === 'rows' || m.type === 'appendRows' ? m.rows.flatMap((row) => ('subject' in row ? [row.subject] : [])) : []));
    }

    function revealed(): string[] {
      return messages.flatMap((m) => (m.type === 'revealCommit' ? [m.hash] : []));
    }

    async function jump(id: number, direction: JumpToMatchMessage['direction'], from?: string): Promise<string | undefined> {
      const before = revealed().length;
      await session.handle({ type: 'jumpToMatch', id, direction, ...(from === undefined ? {} : { from }) });
      const after = revealed();
      return after.length > before ? after.at(-1) : undefined;
    }

    /** The oldest of 16 commits, 15 pages of 1 below the first. */
    async function deepCommit(subject: string): Promise<string> {
      const deep = await repo.commit(subject);
      for (let i = 1; i < 16; i++) {
        await repo.commit(`hidden ${String(i)}`);
      }
      return deep;
    }

    function appendedSizes(): number[] {
      return messages.flatMap((m) => (m.type === 'appendRows' ? [m.rows.length] : []));
    }

    it('loads pages until the next match is reached, posting its row before revealing it', async () => {
      const needle = await repo.commit('needle');
      await repo.commit('one');
      await repo.commit('two');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      const search = searchMessage('needle');
      await session.handle(search);

      expect(await jump(search.id, 'next')).toBe(needle);
      expect(graphSubjects()).toEqual(['two', 'one', 'needle']);
      expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: needle });
    });

    it('loads the pages up to a deep match in batches that double', async () => {
      const needle = await deepCommit('needle');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');

      expect(await jump(lastSearchId, 'next')).toBe(needle);
      expect(appendedSizes()).toEqual([1, 2, 4, 8]);
    });

    it('loads the pages up to a deep commit shown in the graph in batches that double', async () => {
      const deep = await deepCommit('deep');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

      await session.handle({ type: 'showInGraph', hash: deep });

      expect(appendedSizes()).toEqual([1, 2, 4, 8]);
      expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: deep });
    });

    it('caps the batches up to a deep match at the most commits a batch holds', async () => {
      const needle = await deepCommit('needle');
      start({ pageSize: 1, maxBatchCommits: 4 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');

      expect(await jump(lastSearchId, 'next')).toBe(needle);
      expect(appendedSizes()).toEqual([1, 2, 4, 4, 4]);
    });

    it('caps the batches up to a deep commit shown in the graph at the most commits a batch holds', async () => {
      const deep = await deepCommit('deep');
      start({ pageSize: 1, maxBatchCommits: 4 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

      await session.handle({ type: 'showInGraph', hash: deep });

      expect(appendedSizes()).toEqual([1, 2, 4, 4, 4]);
      expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: deep });
    });

    it('loads a page per batch when a page holds more commits than a batch', async () => {
      const deep = await deepCommit('deep');
      start({ pageSize: 2, maxBatchCommits: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

      await session.handle({ type: 'showInGraph', hash: deep });

      expect(appendedSizes()).toEqual([2, 2, 2, 2, 2, 2, 2]);
      expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: deep });
    });

    it('wraps from the first match back to the last, loading the pages up to it', async () => {
      const oldest = await repo.commit('needle old');
      await repo.commit('one');
      const newest = await repo.commit('needle new');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');

      expect(await jump(lastSearchId, 'previous', newest)).toBe(oldest);
      expect(graphSubjects()).toEqual(['needle new', 'one', 'needle old']);
    });

    it('wraps without loading more pages once every match is loaded', async () => {
      await repo.commit('one');
      await repo.commit('two');
      const needle = await repo.commit('needle');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');

      expect(await jump(lastSearchId, 'next', needle)).toBe(needle);
      expect(graphSubjects()).toEqual(['needle']);
    });

    it('waits for a running search before wrapping, then jumps to the match it found', async () => {
      const needle = await repo.commit('needle');
      start();
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      const search = searchMessage('needle');

      const searching = session.handle(search);
      expect(await jump(search.id, 'next')).toBe(needle);
      await searching;
    });

    it('drops a jump of a superseded search', async () => {
      await repo.commit('needle');
      start();
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');
      const superseded = lastSearchId;
      await found('needle');

      expect(await jump(superseded, 'next')).toBeUndefined();
    });

    it('stops loading pages for a jump once the session is disposed', async () => {
      await repo.commit('needle');
      await repo.commit('one');
      await repo.commit('two');
      let jumping = false;
      start({
        pageSize: 1,
        onPost: (message) => {
          if (jumping && message.type === 'appendRows') {
            session.dispose();
          }
        },
      });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');
      jumping = true;

      expect(await jump(lastSearchId, 'next')).toBeUndefined();
      expect(graphSubjects()).toEqual(['two', 'one']);
    });

    it('shows a commit in the graph, loading the pages up to it', async () => {
      const old = await repo.commit('old');
      await repo.commit('one');
      await repo.commit('two');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

      await session.handle({ type: 'showInGraph', hash: old });

      expect(graphSubjects()).toEqual(['two', 'one', 'old']);
      expect(messages.at(-1)).toEqual({ type: 'revealCommit', hash: old });
    });

    it('shows nothing for a commit the graph does not draw, loading no pages', async () => {
      await repo.commit('root');
      await repo.branch('other');
      await repo.checkout('other');
      const elsewhere = await repo.commit('elsewhere');
      await repo.checkout('main');
      await repo.commit('one');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });

      await session.handle({ type: 'showInGraph', hash: elsewhere });

      expect(graphSubjects()).toEqual(['one']);
      expect(revealed()).toEqual([]);
    });

    it('jumps nowhere among the matches of a search of all branches, loading no pages', async () => {
      await repo.commit('root');
      await repo.branch('other');
      await repo.checkout('other');
      await repo.commit('needle on other');
      await repo.checkout('main');
      await repo.commit('one');
      start({ pageSize: 1 });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle', { allBranches: true });

      expect(await jump(lastSearchId, 'next')).toBeUndefined();
      expect(graphSubjects()).toEqual(['one']);
    });

    it('stops loading pages for a jump once git fails to load the graph', async () => {
      await repo.commit('needle');
      const git = await gatedGit('case " $* " in *" --topo-order "*) echo boom >&2; exit 1 ;; esac\nexec git "$@"');
      start({ gitPath: git.path });
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      await found('needle');

      expect(await jump(lastSearchId, 'next')).toBeUndefined();
      expect(messages.filter((m) => m.type === 'emptyState')).toHaveLength(1);
    });

    it('highlights the search matches, visiting them in graph order, not search order, and wrapping around', async () => {
      await repo.commit('root');
      await repo.branch('feature');
      const m1 = await repo.commit('needle m1');
      await repo.checkout('feature');
      const f1 = await repo.commit('needle f1');
      await repo.checkout('main');
      const m2 = await repo.commit('needle m2');
      await repo.merge('merge feature', 'feature');
      start();
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      expect(await found('needle')).toEqual(['needle m2', 'needle f1', 'needle m1']);
      const id = lastSearchId;

      expect(graphSubjects()).toEqual(['merge feature', 'needle f1', 'needle m2', 'needle m1', 'root']);
      expect(await jump(id, 'next')).toBe(f1);
      expect(await jump(id, 'next', f1)).toBe(m2);
      expect(await jump(id, 'next', m2)).toBe(m1);
      expect(await jump(id, 'next', m1)).toBe(f1);
      expect(await jump(id, 'previous', f1)).toBe(m1);
      expect(await jump(id, 'previous', m1)).toBe(m2);
      expect(await jump(id, 'previous')).toBe(m1);
    });
  });

  describe('Filter-mode graph', () => {
    function graphOf(id: number): SearchGraphMessage[] {
      return messages.filter((m): m is SearchGraphMessage => m.type === 'searchGraph' && m.id === id);
    }

    /** Each drawn row's parents, by subject, first parent first, read back from its lanes: what the graph shows, edge by edge. */
    function edges(rows: readonly CommitRow[]): Record<string, string[]> {
      const parents: Record<string, string[]> = {};
      // The row each lane leaves from, and which of its parents the lane leads to.
      let lanes: { readonly child: string; readonly parent: number }[] = [];
      for (const { subject, graph } of rows) {
        parents[subject] = [];
        for (const curve of graph.curves) {
          const ending = curve.kind === 'merge' ? curve.from : curve.kind === 'intoNode' ? graph.node : undefined;
          if (ending !== undefined) {
            const lane = lanes[ending];
            if (lane === undefined) {
              throw new Error(`${subject}: lane ${String(ending)} comes from no row`);
            }
            (parents[lane.child] ?? [])[lane.parent] = subject;
          }
        }
        const next: typeof lanes = [];
        let branches = 0;
        for (const curve of graph.curves) {
          if (curve.kind === 'lane') {
            next[curve.to] = lanes[curve.from] ?? { child: '?', parent: 0 };
          } else if (curve.kind === 'branch') {
            next[curve.to] = { child: subject, parent: ++branches };
          } else if (curve.kind === 'outOfNode') {
            next[graph.node] = { child: subject, parent: 0 };
          }
        }
        lanes = next;
      }
      return parents;
    }

    /** A completed Filter-mode search's graph, as edges. */
    async function graphed(text: string, toggles: Toggles = {}): Promise<Record<string, string[]>> {
      const message = searchMessage(text, { graph: true, ...toggles });
      await session.handle(message);
      const graphs = graphOf(message.id);
      expect(graphs).toHaveLength(1);
      return edges(graphs[0]?.rows ?? []);
    }

    it('links each match to the nearest matching commit several hidden commits back', async () => {
      await repo.commit('needle root');
      await repo.commit('hidden 1');
      await repo.commit('hidden 2');
      await repo.commit('needle middle');
      await repo.commit('hidden 3');
      await repo.commit('hidden 4');
      await repo.commit('hidden 5');
      await repo.commit('needle top');
      await repo.commit('hidden head');
      start();

      expect(await graphed('needle')).toEqual({ 'needle top': ['needle middle'], 'needle middle': ['needle root'], 'needle root': [] });
    });

    it('draws a matching merge with both of its branches', async () => {
      await repo.commit('needle root');
      await repo.branch('feature');
      await repo.commit('hidden on main');
      await repo.commit('needle on main');
      await repo.checkout('feature');
      await repo.commit('hidden on feature');
      await repo.commit('needle on feature');
      await repo.checkout('main');
      await repo.merge('needle merge', 'feature');
      start();

      expect(await graphed('needle')).toEqual({
        'needle merge': ['needle on main', 'needle on feature'],
        'needle on feature': ['needle root'],
        'needle on main': ['needle root'],
        'needle root': [],
      });
    });

    it('links a match to both branches a hidden merge below it joins', async () => {
      await repo.commit('needle root');
      await repo.branch('feature');
      await repo.commit('needle on main');
      await repo.checkout('feature');
      await repo.commit('needle on feature');
      await repo.checkout('main');
      await repo.merge('hidden merge', 'feature');
      await repo.commit('needle top');
      start();

      expect(await graphed('needle')).toEqual({
        'needle top': ['needle on main', 'needle on feature'],
        'needle on feature': ['needle root'],
        'needle on main': ['needle root'],
        'needle root': [],
      });
    });

    it('drops a matching ancestor that another of its parents reaches', async () => {
      await repo.commit('needle root');
      await repo.commit('hidden fork');
      await repo.branch('feature');
      await repo.commit('needle on main');
      await repo.checkout('feature');
      await repo.commit('hidden on feature');
      await repo.checkout('main');
      await repo.merge('hidden merge', 'feature');
      await repo.commit('needle top');
      start();

      expect(await graphed('needle')).toEqual({ 'needle top': ['needle on main'], 'needle on main': ['needle root'], 'needle root': [] });
    });

    it.each(['path:a', 'code:needle', 'before:2023-06-05', 'after:2023-05-01 msg:m'])(
      'links matches of %s, which git limits, through the commits git hides',
      async (query) => {
        vi.stubEnv('TZ', 'UTC');
        const early = new Date('2023-06-01T12:00:00Z');
        const late = new Date('2023-06-10T12:00:00Z');
        await repo.commit('m1', { files: { a: 'needle\n' }, date: early });
        await repo.commit('h1', { files: { b: '1' }, date: late });
        await repo.commit('h2', { files: { b: '2' }, date: late });
        await repo.commit('m2', { files: { a: '' }, date: early });
        await repo.commit('h3', { files: { b: '3' }, date: late });
        start();


        expect(await graphed(query)).toEqual({ m2: ['m1'], m1: [] });
      },
    );

    it('posts the graph once the search is done, after its streamed matches', async () => {
      await repo.commit('needle one');
      await repo.commit('hidden');
      await repo.commit('needle two');
      start({ pageSize: 1 });
      const message = searchMessage('needle', { graph: true });

      await session.handle(message);

      expect(
        messages.flatMap((m) =>
          m.type === 'searchResults' ? [`${m.done ? 'done' : 'running'}: ${m.rows.map((r) => r.subject).join()}`] : m.type === 'searchGraph' ? [`graph: ${m.rows.map((r) => r.subject).join()}`] : [],
        ),
      ).toEqual(['running: ', 'running: needle two', 'running: needle one', 'done: ', 'graph: needle two,needle one']);
    });

    it.each<[string, string, Toggles]>([
      ['in Highlight mode', 'needle', { graph: false }],
      ['without matches', 'nothing', { graph: true }],
    ])('posts no graph %s', async (_, text, toggles) => {
      await repo.commit('needle');
      start();
      const message = searchMessage(text, toggles);

      await session.handle(message);

      expect(resultsOf(message.id).at(-1)).toMatchObject({ done: true });
      expect(graphOf(message.id)).toEqual([]);
    });

    it('kills the graph of a search superseded while git walks its ancestry', async () => {
      await repo.commit('needle');
      const git = await gatedGit('git "$@" || exit\ncase " $* " in *" --format=%H%x00%P "*) wait_gate ;; esac');
      const first = searchMessage('needle', { graph: true });
      const second = searchMessage('needle');
      let superseding: Promise<void> | undefined;
      start({
        gitPath: git.path,
        onPost: (message) => {
          if (message.type === 'searchResults' && message.id === first.id && message.done) {
            superseding ??= session.handle(second);
          }
        },
      });

      // The gate never opens: this resolves only once git is killed.
      await session.handle(first);
      await superseding;

      expect(graphOf(first.id)).toEqual([]);
      expect(resultsOf(second.id).at(-1)).toMatchObject({ done: true });
    });

    it('reports a git failure walking the ancestry as the search error and rejects', async () => {
      await repo.commit('needle');
      const git = await gatedGit('case " $* " in *" --format=%H%x00%P "*) echo boom >&2; exit 1 ;; esac\nexec git "$@"');
      start({ gitPath: git.path });
      const message = searchMessage('needle', { graph: true });

      await expect(session.handle(message)).rejects.toThrow(/^git log exited with code 1: boom$/);
      expect(errorMessage(resultsOf(message.id).at(-1))).toBe('git log exited with code 1: boom');
      expect(graphOf(message.id)).toEqual([]);
    });

    it('colours result lanes, nodes and refs as the graph does the same commits', async () => {
      await repo.commit('needle root');
      await repo.addRemote('origin');
      await repo.commit('needle pushed');
      await repo.push('origin', 'main', { setUpstream: true });
      await repo.commit('hidden');
      await repo.commit('needle head');
      start();
      await session.handle({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
      const message = searchMessage('needle', { graph: true });
      await session.handle(message);
      const drawing = ({ subject, graph, refs }: CommitRow): unknown => ({ subject, nodeKind: graph.nodeKind, nodeColor: graph.nodeColor, refs });

      const results = graphOf(message.id).flatMap((m) => m.rows.map(drawing));
      const graph = messages.flatMap((m) => (m.type === 'rows' ? m.rows.flatMap((row) => ('hash' in row && row.subject.startsWith('needle') ? [drawing(row)] : [])) : []));

      expect(results).toEqual(graph);
      expect(results).toMatchObject([{ nodeKind: 'HEAD', nodeColor: GraphColor.historyItemRef }, { nodeColor: GraphColor.historyItemRemoteRef }, {}]);
    });
  });
});
