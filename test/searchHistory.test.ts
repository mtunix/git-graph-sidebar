import { describe, expect, it } from 'vitest';
import { rememberSearch, SEARCH_HISTORY_SIZE, searchHistoryOf } from '../src/core/searchHistory';

describe('rememberSearch', () => {
  it.each<[string, readonly string[], string, readonly string[]]>([
    ['starts a history', [], 'a', ['a']],
    ['puts the query first', ['b'], 'a', ['a', 'b']],
    ['moves a repeated query first, keeping it once', ['a', 'b'], 'b', ['b', 'a']],
    ['trims the query', ['a'], ' a ', ['a']],
    ['ignores a blank query', ['a'], '  ', ['a']],
    ['replaces the newest query with a longer edit of it', ['author:a', 'b'], 'author:alice', ['author:alice', 'b']],
    ['replaces the newest query with a shorter edit of it', ['author:alice', 'b'], 'author:al', ['author:al', 'b']],
    ['keeps the newest query when an earlier one runs again', ['fix parser', 'fix'], 'fix', ['fix', 'fix parser']],
  ])('%s', (_, history, text, expected) => {
    expect(rememberSearch(history, text)).toEqual(expected);
  });

  it('drops the oldest query beyond the cap', () => {
    const full = Array.from({ length: SEARCH_HISTORY_SIZE }, (_, i) => String(i));

    const history = rememberSearch(full, 'new');

    expect(history).toHaveLength(SEARCH_HISTORY_SIZE);
    expect(history[0]).toBe('new');
    expect(history.at(-1)).toBe(String(SEARCH_HISTORY_SIZE - 2));
  });
});

describe('searchHistoryOf', () => {
  it.each<[string, unknown, readonly string[]]>([
    ['reads a stored history', ['a', 'b'], ['a', 'b']],
    ['reads nothing stored as no history', undefined, []],
    ['reads a value that is no list as no history', 'a', []],
    ['reads a list holding a non-string as no history', ['a', 1], []],
  ])('%s', (_, stored, expected) => {
    expect(searchHistoryOf(stored)).toEqual(expected);
  });
});
