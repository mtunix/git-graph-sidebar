import type { JSX } from 'preact';
import type { SearchInput } from '../protocol';
import { formatNumber, strings } from './l10n';
import { describeSearchResults, type SearchResults } from './searchResults';
import type { SearchMode } from './vscodeApi';

interface SearchBoxProps {
  readonly input: SearchInput;
  /** Absent while no search is active. */
  readonly results: SearchResults | undefined;
  readonly onInput: (input: SearchInput) => void;
  readonly mode: SearchMode;
  readonly onModeChange: (mode: SearchMode) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

export function SearchBox({ input, results, onInput, mode, onModeChange, onKeyDown }: SearchBoxProps): JSX.Element {
  return (
    <div class="search">
      <div class={results?.error === undefined ? 'search-field' : 'search-field invalid'}>
        <input
          type="text"
          placeholder={strings.searchCommits}
          aria-label={strings.searchCommits}
          aria-invalid={results?.error !== undefined}
          spellcheck={false}
          value={input.text}
          onInput={(event) => {
            onInput({ ...input, text: event.currentTarget.value });
          }}
          onKeyDown={onKeyDown}
        />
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
      {results !== undefined && (
        <div class={results.error === undefined ? 'search-status' : 'search-status error'} aria-live="polite">
          {describeSearchResults(results, strings, formatNumber)}
        </div>
      )}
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
    <button
      type="button"
      class="search-toggle"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      onClick={() => {
        props.onToggle(!props.pressed);
      }}
    >
      <span class={`codicon codicon-${props.icon}`} />
    </button>
  );
}
