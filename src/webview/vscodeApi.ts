import { isSearchInput, type SearchInput, type WebviewMessage } from '../protocol';

/** UI state VS Code keeps while the view is hidden; the webview itself is destroyed. */
export interface WebviewState {
  readonly scrollTop: number;
  /** Hashes of expanded commits. */
  readonly expanded: readonly string[];
  readonly search: SearchInput;
}

export interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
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
    isSearchInput(value.search)
  );
}

export function getVsCodeApi(): VsCodeApi {
  const api = acquireVsCodeApi();
  return {
    postMessage: (message) => {
      api.postMessage(message);
    },
    getState: () => {
      const state = api.getState();
      return isWebviewState(state) ? state : undefined;
    },
    setState: (state) => {
      api.setState(state);
    },
  };
}
