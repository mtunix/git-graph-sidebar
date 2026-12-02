import { setTimeout } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { RegexMatcher, RegexTimeoutError } from '../src/core/regexMatcher';
import type { RegexTerm, SearchCommit } from '../src/core/searchQuery';

function commit(subject: string, fields: Partial<SearchCommit> = {}): SearchCommit {
  return { hash: 'a'.repeat(40), subject, body: '', author: 'Ada <ada@example.com>', committer: 'Ada <ada@example.com>', ...fields };
}

/** Backtracks for minutes over `slowCommit`. */
const slowTerms: RegexTerm[] = [[{ field: 'subject', pattern: /(a+)+$/ }]];
const slowCommit = commit(`${'a'.repeat(30)}!`);

describe('RegexMatcher', () => {
  let matcher: RegexMatcher | undefined;

  afterEach(() => {
    matcher?.close();
  });

  it('matches a commit when each term has a pattern matching its field', async () => {
    matcher = new RegexMatcher(
      [
        [
          { field: 'subject', pattern: /^fix/ },
          { field: 'body', pattern: /fix/ },
        ],
        [{ field: 'author', pattern: /^Ada / }],
      ],
      new AbortController().signal,
    );

    expect(
      await matcher.match([commit('fix it'), commit('docs', { body: 'a fix' }), commit('fix it', { author: 'Bob <bob@example.com>' }), commit('docs')]),
    ).toEqual([true, true, false, false]);
  });

  it('rejects with a RegexTimeoutError when a batch matches too slowly', async () => {
    matcher = new RegexMatcher(slowTerms, new AbortController().signal);

    await expect(matcher.match([slowCommit])).rejects.toThrow(RegexTimeoutError);
  });

  it('rejects as aborted by the signal once it aborts mid-batch', async () => {
    const abort = new AbortController();
    matcher = new RegexMatcher(slowTerms, abort.signal);
    const superseded = new Error('superseded');

    const matching = matcher.match([slowCommit]);
    abort.abort(superseded);

    await expect(matching).rejects.toMatchObject({ name: 'AbortError', cause: superseded });
  });

  it('terminates the worker when a batch fails, so its pattern stops backtracking', async () => {
    const abort = new AbortController();
    matcher = new RegexMatcher(slowTerms, abort.signal);
    const matching = matcher.match([slowCommit]);
    await setTimeout(200);
    abort.abort();
    await matching.catch(() => undefined);

    const before = process.cpuUsage();
    await setTimeout(300);
    const { user } = process.cpuUsage(before);

    expect(user / 1000).toBeLessThan(150);
  });
});
