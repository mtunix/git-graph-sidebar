import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GraphSession } from '../src/core/graphSession';
import { PROTOCOL_VERSION, type HostMessage, type RefFilter, type SearchMessage, type SearchResultsMessage } from '../src/protocol';
import { FIXTURE_EPOCH_SECONDS, FixtureRepo } from './fixture';

type Toggles = Partial<Pick<SearchMessage, 'matchCase' | 'regex'>>;

const plainAuthor = { name: 'Plain', email: 'plain@example.com' };

describe('GraphSession search', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];
  let lastSearchId = 0;

  /** `onPost` runs after each message is recorded. */
  function start(options: { pageSize?: number; refFilter?: RefFilter; onPost?: (message: HostMessage) => void } = {}): void {
    messages = [];
    session = new GraphSession(
      { repositoryRoot: repo.path, gitPath: 'git', pageSize: options.pageSize ?? 200, refFilter: options.refFilter },
      (message) => {
        messages.push(message);
        options.onPost?.(message);
      },
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.resolve(),
    );
  }

  function searchMessage(text: string, toggles: Toggles = {}): SearchMessage {
    return { type: 'search', id: ++lastSearchId, text, matchCase: false, regex: false, ...toggles };
  }

  function resultsOf(id: number): SearchResultsMessage[] {
    return messages.filter((m): m is SearchResultsMessage => m.type === 'searchResults' && m.id === id);
  }

  /** Subjects of a completed search's matches. */
  async function found(text: string, toggles: Toggles = {}): Promise<string[]> {
    const message = searchMessage(text, toggles);
    await session.handle(message);
    const results = resultsOf(message.id);
    expect(results.at(-1)).toMatchObject({ done: true });
    expect(results.filter((r) => r.error !== undefined)).toEqual([]);
    return results.flatMap((r) => r.rows.map((row) => row.subject));
  }

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    session.dispose();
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

  it('posts a match with its subject, author name and author date', async () => {
    const hash = await repo.commit('needle', { author: plainAuthor });
    start();
    const message = searchMessage('needle');

    await session.handle(message);

    expect(resultsOf(message.id).flatMap((r) => r.rows)).toEqual([
      { hash, subject: 'needle', author: 'Plain', authorDate: FIXTURE_EPOCH_SECONDS * 1000 },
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
    expect(results[0]?.error).toMatch(/^Invalid regular expression: /);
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

  it('searches nothing when the ref filter draws no ref', async () => {
    await repo.commit('needle');
    await repo.checkout('--detach');
    await repo.git('branch', '--delete', 'main');
    start({ refFilter: 'all' });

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

    expect(resultsOf(first.id)).toEqual([{ type: 'searchResults', id: first.id, rows: [], done: false }]);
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

  it('answers a query without terms as done, without running git', async () => {
    start();
    const message = searchMessage('author: ');

    await session.handle(message);

    expect(resultsOf(message.id)).toEqual([{ type: 'searchResults', id: message.id, rows: [], done: true }]);
  });

  it('reports a git failure as the search error and rejects', async () => {
    start();
    const message = searchMessage('needle');

    await expect(session.handle(message)).rejects.toThrow(/^git log exited with code 128: /);
    const last = resultsOf(message.id).at(-1);
    expect(last).toMatchObject({ rows: [], done: true });
    expect(last?.error).toMatch(/^git log exited with code 128: /);
  });

  it('drops a search cancelled by dispose', async () => {
    await repo.commit('needle');
    start();
    const message = searchMessage('needle');

    const searching = session.handle(message);
    session.dispose();
    await searching;

    expect(resultsOf(message.id)).toEqual([{ type: 'searchResults', id: message.id, rows: [], done: false }]);
  });
});
