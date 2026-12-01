import type { SearchInput } from '../protocol';

/** A search broadened to all branches stays broad until its text is cleared. */
export function narrowWhenCleared(input: SearchInput): SearchInput {
  return input.text.trim() === '' ? { ...input, allBranches: false } : input;
}
