import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { SearchInput } from '../protocol';
import { formatNumber, strings } from './l10n';
import { recallSearch, type Recall } from './searchRecall';
import { describeSearchResults, type SearchResults } from './searchResults';
import { hasModifier } from './treeKeys';
import type { SearchMode } from './searchInput';

interface SearchBoxProps {
  readonly input: SearchInput;
  /** Absent while no search is active. */
  readonly results: SearchResults | undefined;
  /** Earlier queries, newest first. */
  readonly history: readonly string[];
  readonly onInput: (input: SearchInput) => void;
  readonly mode: SearchMode;
  readonly onModeChange: (mode: SearchMode) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

export function SearchBox({ input, results, history, onInput, mode, onModeChange, onKeyDown }: SearchBoxProps): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const recall = useRef<Recall>(undefined);

  useEffect(() => {
    // Ctrl or Cmd, as the find key check of VS Code's webview host page.
    const focusOnFind = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        field.current?.focus();
        field.current?.select();
      }
    };
    window.addEventListener('keydown', focusOnFind);
    return () => {
      window.removeEventListener('keydown', focusOnFind);
    };
  }, []);

  const recallOnArrow = (event: KeyboardEvent): void => {
    if (hasModifier(event)) {
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      // The caret stays where it is.
      event.preventDefault();
      const next = recallSearch(recall.current, history, input.text, event.key === 'ArrowUp' ? 'older' : 'newer');
      if (next !== undefined) {
        recall.current = next.recall;
        onInput({ ...input, text: next.text });
      }
    }
  };

  return (
    <div class="search">
      <div class={results?.error === undefined ? 'search-field' : 'search-field invalid'}>
        <input
          ref={field}
          type="text"
          placeholder={strings.searchCommits}
          aria-label={strings.searchCommits}
          aria-invalid={results?.error !== undefined}
          spellcheck={false}
          value={input.text}
          onInput={(event) => {
            onInput({ ...input, text: event.currentTarget.value });
          }}
          onKeyDown={(event) => {
            onKeyDown(event);
            recallOnArrow(event);
          }}
        />
        {input.text !== '' && (
          <IconButton
            label={strings.clearSearch}
            icon="close"
            onClick={() => {
              onInput({ ...input, text: '' });
              field.current?.focus();
            }}
          />
        )}
        <Toggle
          label={strings.matchCase}
          icon="case-sensitive"
          pressed={input.matchCase}
          onToggle={(matchCase) => {
            onInput({ ...input, matchCase });
          }}
        />
        <Toggle
          label={strings.useRegularExpression}
          icon="regex"
          pressed={input.regex}
          onToggle={(regex) => {
            onInput({ ...input, regex });
          }}
        />
        <Toggle
          label={strings.filterResults}
          icon="list-filter"
          pressed={mode === 'filter'}
          onToggle={(filter) => {
            onModeChange(filter ? 'filter' : 'highlight');
          }}
        />
      </div>
      <div class="search-progress" role="progressbar" aria-label={strings.searching} hidden={results === undefined || results.done} />
      {/* Mounted while empty: a screen reader announces only changes to a live region it already knows. */}
      <div aria-live="polite">
        {results !== undefined && (
          <div class={results.error === undefined ? 'search-status' : 'search-status error'}>
            {describeSearchResults(results, strings, formatNumber)}
            {mode === 'filter' && results.canSearchAllBranches && (
              <>
                {' · '}
                <button
                  type="button"
                  class="search-scope"
                  onClick={() => {
                    onInput({ ...input, allBranches: true });
                    // The button goes with the hint.
                    field.current?.focus();
                  }}
                >
                  {strings.searchAllBranches}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Toggle(props: {
  readonly label: string;
  /** Codicon name. */
  readonly icon: string;
  readonly pressed: boolean;
  readonly onToggle: (pressed: boolean) => void;
}): JSX.Element {
  return (
    <IconButton
      label={props.label}
      icon={props.icon}
      pressed={props.pressed}
      onClick={() => {
        props.onToggle(!props.pressed);
      }}
    />
  );
}

function IconButton(props: {
  readonly label: string;
  /** Codicon name. */
  readonly icon: string;
  /** Absent on a button that toggles nothing. */
  readonly pressed?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button type="button" class="search-toggle" title={props.label} aria-label={props.label} aria-pressed={props.pressed} onClick={props.onClick}>
      <span class={`codicon codicon-${props.icon}`} />
    </button>
  );
}
