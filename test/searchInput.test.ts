import { describe, expect, it } from 'vitest';
import type { SearchInput } from '../src/protocol';
import { narrowWhenCleared, searchedInput } from '../src/webview/searchInput';

const broad: SearchInput = { text: 'fix', matchCase: true, regex: false, allBranches: true };

describe('narrowWhenCleared', () => {
  it.each<[string, SearchInput, SearchInput]>([
    ['keeps a search with text broad', { ...broad, text: 'fix parser' }, { ...broad, text: 'fix parser' }],
    ['narrows a cleared search', { ...broad, text: '' }, { ...broad, text: '', allBranches: false }],
    ['narrows a search of blanks', { ...broad, text: '  ' }, { ...broad, text: '  ', allBranches: false }],
  ])('%s', (_, input, expected) => {
    expect(narrowWhenCleared(input)).toEqual(expected);
  });
});

describe('searchedInput', () => {
  it.each<[string, SearchInput, 'filter' | 'highlight', SearchInput]>([
    ['searches all branches in Filter mode', broad, 'filter', broad],
    ['searches only the drawn refs in Highlight mode', broad, 'highlight', { ...broad, allBranches: false }],
  ])('%s', (_, input, mode, expected) => {
    expect(searchedInput(input, mode)).toEqual(expected);
  });
});
