import { describe, expect, it } from 'vitest';
import type { SearchInput } from '../src/protocol';
import { narrowWhenCleared } from '../src/webview/searchInput';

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
