import { describe, expect, it } from 'vitest';
import { parseSearchQuery, type SearchTerm } from '../src/core/searchQuery';

const plain = { matchCase: false, regex: false };

describe('parseSearchQuery', () => {
  it.each<[string, SearchTerm[]]>([
    ['', []],
    ['  fix   bug ', [{ field: 'any', text: 'fix' }, { field: 'any', text: 'bug' }]],
    ['hash:abc author:ada committer:bob msg:fix', [
      { field: 'hash', text: 'abc' },
      { field: 'author', text: 'ada' },
      { field: 'committer', text: 'bob' },
      { field: 'msg', text: 'fix' },
    ]],
    ['AUTHOR:ada', [{ field: 'author', text: 'ada' }]],
    ['author:"Ada Lovelace" fix', [{ field: 'author', text: 'Ada Lovelace' }, { field: 'any', text: 'fix' }]],
    ['"two words"', [{ field: 'any', text: 'two words' }]],
    ['"hash:abc"', [{ field: 'any', text: 'hash:abc' }]],
    ['say"hi there"', [{ field: 'any', text: 'sayhi there' }]],
    ['"open quote', [{ field: 'any', text: 'open quote' }]],
    ['author: fix', [{ field: 'any', text: 'fix' }]],
    ['author:"" fix', [{ field: 'any', text: 'fix' }]],
    ['unknown:x', [{ field: 'any', text: 'unknown:x' }]],
    ['msg:a:b', [{ field: 'msg', text: 'a:b' }]],
  ])('%j', (text, terms) => {
    expect(parseSearchQuery(text, plain)).toEqual({ terms, ...plain });
  });
});
