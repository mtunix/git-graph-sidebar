import { describe, expect, it } from 'vitest';
import type { RowGraph, SearchError, SearchResultsMessage } from '../src/protocol';
import { appendSearchResults, describeSearchResults, layOutSearchResults, type SearchResults } from '../src/webview/searchResults';

const a = { hash: 'a'.repeat(40), subject: 'a', refs: [], author: 'Ada', authorDate: 0 };
const b = { hash: 'b'.repeat(40), subject: 'b', refs: [], author: 'Bob', authorDate: 0 };
const running: SearchResults = { id: 2, rows: [a], done: false, error: undefined, canSearchAllBranches: false };

function message(patch: Partial<SearchResultsMessage>): SearchResultsMessage {
  return { type: 'searchResults', id: 2, rows: [], done: false, canSearchAllBranches: false, ...patch };
}

describe('appendSearchResults', () => {
  it.each<[string, SearchResultsMessage, SearchResults]>([
    ['appends matches of the same search', message({ rows: [b] }), { ...running, rows: [a, b] }],
    ['takes done and error from the last message', message({ done: true, error: { message: 'boom' } }), { ...running, done: true, error: { message: 'boom' } }],
    ['takes the "search all branches" flag from the last message', message({ canSearchAllBranches: true }), { ...running, canSearchAllBranches: true }],
    ['drops a message of an earlier search', message({ id: 1, rows: [b], done: true }), running],
  ])('%s', (_, incoming, expected) => {
    expect(appendSearchResults(running, incoming)).toEqual(expected);
  });
});

describe('layOutSearchResults', () => {
  const graph: RowGraph = { inputLanes: [], outputLanes: [], node: 0, nodeColor: 0, nodeKind: 'node', curves: [] };
  const done: SearchResults = { ...running, rows: [a, b], done: true };

  it.each<[string, number, SearchResults]>([
    ['replaces the rows of the same search with its graph, in graph order', 2, { ...done, rows: [{ ...b, graph }, { ...a, graph }] }],
    ['drops the graph of an earlier search', 1, done],
  ])('%s', (_, id, expected) => {
    expect(layOutSearchResults(done, { type: 'searchGraph', id, rows: [{ ...b, graph }, { ...a, graph }] })).toEqual(expected);
  });
});

describe('describeSearchResults', () => {
  const text = {
    searching: 'Searching…',
    noResults: 'No results',
    oneResult: '1 result',
    results: '{0} results',
    repeatedSearchPrefix: 'Use {0} once',
    regexTooSlow: 'Too slow',
    invalidRegex: 'Bad pattern: {0}',
  };
  const results = (count: number, done: boolean, error?: SearchError): SearchResults => ({
    id: 1,
    rows: Array<typeof a>(count).fill(a),
    done,
    error,
    canSearchAllBranches: false,
  });

  it.each<[string, SearchResults, string]>([
    ['searching before the first match', results(0, false), 'Searching…'],
    ['no results once done', results(0, true), 'No results'],
    ['one result', results(1, false), '1 result'],
    ['a localised count of several', results(1200, true), '#1200 results'],
    ['the error over any count', results(2, true, { message: 'boom' }), 'boom'],
    ['a repeated prefix, with its colon', results(0, true, { repeatedPrefix: 'code' }), 'Use code: once'],
    ['a regular expression too slow to match', results(2, true, { regexTooSlow: true }), 'Too slow'],
    ['an invalid regular expression, with its reason', results(0, true, { invalidRegex: 'Unterminated group' }), 'Bad pattern: Unterminated group'],
  ])('%s', (_, current, expected) => {
    expect(describeSearchResults(current, text, (count) => `#${String(count)}`)).toBe(expected);
  });
});
