import { describe, expect, it } from 'vitest';
import type { SearchInput } from '../src/protocol';
import { narrowWhenCleared, scrollAcrossSearch, searchedInput } from '../src/webview/searchInput';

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
  const narrow: SearchInput = { ...broad, allBranches: false };

  it.each<[string, SearchInput, 'filter' | 'highlight', string | undefined, SearchInput]>([
    ['searches all branches in Filter mode', broad, 'filter', undefined, broad],
    ['searches only the drawn refs in Highlight mode', broad, 'highlight', undefined, narrow],
    ["searches all branches for the host's text, the input narrow", narrow, 'filter', 'fix', broad],
    ["searches the input's own scope once its text is not the host's", narrow, 'filter', 'fix parser', narrow],
    ["searches only the drawn refs for the host's text in Highlight mode", narrow, 'highlight', 'fix', narrow],
  ])('%s', (_, input, mode, allBranchesText, expected) => {
    expect(searchedInput(input, mode, allBranchesText)).toEqual(expected);
  });
});

describe('scrollAcrossSearch', () => {
  it.each<[string, boolean, boolean, number | undefined, ReturnType<typeof scrollAcrossSearch>]>([
    ['saves the scroll as a search starts', false, true, undefined, { saved: 120, restore: undefined }],
    ['keeps the saved scroll while the search changes', true, true, 40, { saved: 40, restore: undefined }],
    ['restores the saved scroll as the search ends', true, false, 40, { saved: undefined, restore: 40 }],
  ])('%s', (_, wasSearching, searching, saved, expected) => {
    expect(scrollAcrossSearch(wasSearching, searching, 120, saved)).toEqual(expected);
  });
});
