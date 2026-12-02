import type { SearchInput } from '../protocol';

/** A search broadened to all branches stays broad until its text is cleared. */
export function narrowWhenCleared(input: SearchInput): SearchInput {
  return input.text.trim() === '' ? { ...input, allBranches: false } : input;
}

/** Filter lists only the matches; Highlight marks them in the graph. */
export type SearchMode = 'filter' | 'highlight';

/** What a search in `mode` sends: Highlight marks matches in the graph, which draws only the ref filter's refs.
 * `allBranchesText`: a text the host searches all branches for, leaving the input's own scope as the user set it. */
export function searchedInput(input: SearchInput, mode: SearchMode, allBranchesText?: string): SearchInput {
  const allBranches = mode === 'filter' && (input.allBranches || input.text === allBranchesText);
  return allBranches === input.allBranches ? input : { ...input, allBranches };
}

/** The graph's scroll across a search: saved as the search starts, handed back to restore as it ends. */
export function scrollAcrossSearch(
  wasSearching: boolean,
  searching: boolean,
  scrollTop: number,
  saved: number | undefined,
): { readonly saved: number | undefined; readonly restore: number | undefined } {
  if (searching) {
    return { saved: wasSearching ? saved : scrollTop, restore: undefined };
  }
  return { saved: undefined, restore: saved };
}
