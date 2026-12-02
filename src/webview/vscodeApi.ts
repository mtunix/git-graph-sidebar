import { readDataBlock } from './dataBlock';
import { isSearchInput, type SearchInput, type TreeFocusMessage, type WebviewMessage } from '../protocol';
import type { SearchMode } from './searchInput';

/** UI state VS Code keeps while the view is hidden; the webview itself is destroyed. */
export interface WebviewState {
  readonly scrollTop: number;
  /** `ownerKey`s of the expanded rows: commit hashes, changes rows' directions. */
  readonly expanded: readonly string[];
  /** Expanded merges compared with a parent other than their first. */
  readonly chosenParents?: readonly (readonly [hash: string, parent: string])[];
  readonly search: SearchInput;
  /** Absent: Filter. */
  readonly searchMode?: SearchMode;
  /** The graph's scroll before the search; absent while no search runs. */
  readonly preSearchScrollTop?: number | undefined;
  /** The search text the host asked to search all branches for; see `searchedInput`. */
  readonly allBranchesText?: string | undefined;
}

export interface VsCodeApi {
  postMessage(message: WebviewMessage | TreeFocusMessage): void;
  getState(): WebviewState | undefined;
  setState(state: WebviewState): void;
}

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

function isWebviewState(value: unknown): value is WebviewState {
  return (
    typeof value === 'object' &&
    value !== null &&
    'scrollTop' in value &&
    typeof value.scrollTop === 'number' &&
    'expanded' in value &&
    Array.isArray(value.expanded) &&
    value.expanded.every((hash) => typeof hash === 'string') &&
    'search' in value &&
    isSearchInput(value.search) &&
    (!('chosenParents' in value) || (Array.isArray(value.chosenParents) && value.chosenParents.every(isHashPair))) &&
    (!('searchMode' in value) || value.searchMode === 'filter' || value.searchMode === 'highlight') &&
    (!('preSearchScrollTop' in value) || value.preSearchScrollTop === undefined || typeof value.preSearchScrollTop === 'number') &&
    (!('allBranchesText' in value) || value.allBranchesText === undefined || typeof value.allBranchesText === 'string')
  );
}

function isHashPair(value: unknown): value is readonly [string, string] {
  return Array.isArray(value) && value.length === 2 && value.every((hash) => typeof hash === 'string');
}

/** The repository the host rendered the page for; absent while it shows none. */
function pageRepository(): string | undefined {
  const value = readDataBlock('repository');
  return typeof value === 'string' ? value : undefined;
}

/** State saved for another repository reads as none. */
export function getVsCodeApi(): VsCodeApi {
  const api = acquireVsCodeApi();
  const repository = pageRepository();
  return {
    postMessage: (message) => {
      api.postMessage(message);
    },
    getState: () => {
      const state = api.getState();
      return isWebviewState(state) && 'repository' in state && state.repository === repository ? state : undefined;
    },
    setState: (state) => {
      api.setState({ ...state, repository });
    },
  };
}
