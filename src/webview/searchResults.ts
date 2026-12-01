import type { SearchError, SearchResultRow, SearchResultsMessage, WebviewStrings } from '../protocol';
import { fillPlaceholders } from './format';

/** What the webview shows of the last search it sent. */
export interface SearchResults {
  readonly id: number;
  readonly rows: readonly SearchResultRow[];
  readonly done: boolean;
  readonly error: SearchError | undefined;
  readonly canSearchAllBranches: boolean;
}

/** Messages of an earlier search, still in flight when the next one started, are dropped. */
export function appendSearchResults(results: SearchResults, message: SearchResultsMessage): SearchResults {
  if (message.id !== results.id) {
    return results;
  }
  const { done, error, canSearchAllBranches } = message;
  return { id: results.id, rows: results.rows.concat(message.rows), done, error, canSearchAllBranches };
}

/** The line under the search box; `formatCount` localises the match count. */
export function describeSearchResults(
  { rows, done, error }: SearchResults,
  text: Pick<WebviewStrings, 'searching' | 'noResults' | 'oneResult' | 'results' | 'repeatedSearchPrefix'>,
  formatCount: (count: number) => string,
): string {
  if (error !== undefined) {
    return 'message' in error ? error.message : fillPlaceholders(text.repeatedSearchPrefix, [`${error.repeatedPrefix}:`]);
  }
  if (rows.length === 0) {
    return done ? text.noResults : text.searching;
  }
  return rows.length === 1 ? text.oneResult : fillPlaceholders(text.results, [formatCount(rows.length)]);
}
