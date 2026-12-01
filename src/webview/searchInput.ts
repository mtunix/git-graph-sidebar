import type { SearchInput } from '../protocol';

/** A search broadened to all branches stays broad until its text is cleared. */
export function narrowWhenCleared(input: SearchInput): SearchInput {
  return input.text.trim() === '' ? { ...input, allBranches: false } : input;
}

/** Filter lists only the matches; Highlight marks them in the graph. */
export type SearchMode = 'filter' | 'highlight';

/** What a search in `mode` sends: Highlight marks matches in the graph, which draws only the ref filter's refs. */
export function searchedInput(input: SearchInput, mode: SearchMode): SearchInput {
  return mode === 'highlight' && input.allBranches ? { ...input, allBranches: false } : input;
}
