import { describe, expect, it } from 'vitest';
import { compileSearchQuery, InvalidRegexError, parseSearchQuery, pathSearch, type SearchTerm } from '../src/core/searchQuery';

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
    ['path:src/ code:"x = 1" after:2024-01-01 before:"2 weeks ago"', [
      { field: 'path', text: 'src/' },
      { field: 'code', text: 'x = 1' },
      { field: 'after', text: '2024-01-01' },
      { field: 'before', text: '2 weeks ago' },
    ]],
  ])('%j', (text, terms) => {
    expect(parseSearchQuery(text, plain)).toEqual({ terms, ...plain });
  });
});

describe('pathSearch', () => {
  it.each<[string, string, string | undefined]>([
    ['a plain path', 'src/a.ts', 'path:src/a.ts'],
    ['a path with a space, quoted', 'docs/a b.md', 'path:"docs/a b.md"'],
    ['a path with a tab, quoted', 'a\tb', 'path:"a\tb"'],
    ['the repository root as the whole repository', '', 'path:.'],
    ['no query for a double quote', 'a"b', undefined],
  ])('builds %s', (_, path, query) => {
    expect(pathSearch(path)).toBe(query);
  });

  it.each(['src/a.ts', 'docs/a b.md', 'a\tb'])('reads back %j as its path', (path) => {
    expect(parseSearchQuery(pathSearch(path) ?? '', plain).terms).toEqual([{ field: 'path', text: path }]);
  });
});

describe('compileSearchQuery', () => {
  it.each<[string, string, string]>([
    ['an unterminated group', 'fix(', 'Unterminated group'],
    ['a pattern holding the separator', '"a: ("', 'Unterminated group'],
    ['a range out of order', '[b-a]', 'Range out of order in character class'],
  ])('reports %s by the engine\'s reason alone', (_, text, reason) => {
    expect(() => compileSearchQuery(parseSearchQuery(text, { matchCase: false, regex: true }))).toThrow(new InvalidRegexError(reason));
  });
});
