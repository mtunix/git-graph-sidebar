/** Most queries the search history keeps. */
export const SEARCH_HISTORY_SIZE = 20;

/** The stored search history, newest first; a value of another shape is no history. */
export function searchHistoryOf(stored: unknown): string[] {
  return Array.isArray(stored) && stored.every((entry) => typeof entry === 'string') ? stored : [];
}

/** `history` with `text` as its newest query; blank text leaves it as it is. */
export function rememberSearch(history: readonly string[], text: string): readonly string[] {
  const query = text.trim();
  if (query === '') {
    return history;
  }
  const [newest, ...older] = history;
  // Each typing pause runs a search; an edit of the newest query replaces it.
  const edited = newest !== undefined && !history.includes(query) && (query.startsWith(newest) || newest.startsWith(query));
  return [query, ...(edited ? older : history).filter((entry) => entry !== query)].slice(0, SEARCH_HISTORY_SIZE);
}
