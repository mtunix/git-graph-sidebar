import type { SearchError, SearchGraphMessage, SearchResultsMessage, WebviewStrings } from '../protocol';
import { fillPlaceholders } from './format';
import type { ListedCommit } from './rows';

/** What the webview shows of the last search it sent. */
export interface SearchResults {
  readonly id: number;
  /** Flat as they stream in; with lanes once the search's graph arrives. */
  readonly rows: readonly ListedCommit[];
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

export function layOutSearchResults(results: SearchResults, message: SearchGraphMessage): SearchResults {
  return message.id === results.id ? { ...results, rows: message.rows } : results;
}

/** The line under the search box; `formatCount` localises the match count. */
export function describeSearchResults(
  { rows, done, error }: SearchResults,
  text: Pick<WebviewStrings, 'searching' | 'noResults' | 'oneResult' | 'results' | 'repeatedSearchPrefix' | 'regexTooSlow' | 'invalidRegex'>,
  formatCount: (count: number) => string,
): string {
  if (error !== undefined) {
    if ('message' in error) {
      return error.message;
    }
    if ('invalidRegex' in error) {
      return fillPlaceholders(text.invalidRegex, [error.invalidRegex]);
    }
    return 'repeatedPrefix' in error ? fillPlaceholders(text.repeatedSearchPrefix, [`${error.repeatedPrefix}:`]) : text.regexTooSlow;
  }
  if (rows.length === 0) {
    return done ? text.noResults : text.searching;
  }
  return rows.length === 1 ? text.oneResult : fillPlaceholders(text.results, [formatCount(rows.length)]);
}
