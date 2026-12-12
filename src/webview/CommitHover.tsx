import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CommitDetails, Signature } from '../protocol';
import { fillPlaceholders } from './format';
import { formatDate, formatNumber, formatRelativeDate, strings } from './l10n';
import { RefBadge } from './RefBadges';
import type { ListedCommit } from './rows';

const SHOW_DELAY_MS = 500;
/** Time to cross from a row onto the next row or the pane. */
const HIDE_DELAY_MS = 200;

export interface HoverTarget {
  readonly commit: ListedCommit;
  /** Kept in view above the pane. */
  readonly row: Element;
  /** Opened by the keyboard: the pane takes focus, so screen readers read it, and hands it back here when it closes. */
  readonly returnFocus?: HTMLElement;
}

export interface Hover {
  readonly target: HoverTarget | undefined;
  readonly enterRow: (commit: ListedCommit, row: Element) => void;
  /** At once, for the keyboard. */
  readonly showFor: (commit: ListedCommit, row: Element, returnFocus: HTMLElement) => void;
  /** The pointer left the row or the pane. */
  readonly leave: () => void;
  readonly enterCard: () => void;
  readonly hide: () => void;
}

/** The commit whose pane is open: the last one the pointer rested on, kept while the pointer is on a commit row or the pane. */
export function useHover(): Hover {
  const [target, setTarget] = useState<HoverTarget>();
  const shown = useRef<string>(undefined);
  const showTimer = useRef<number>(undefined);
  const hideTimer = useRef<number>(undefined);

  useEffect(
    () => () => {
      clearTimeout(showTimer.current);
      clearTimeout(hideTimer.current);
    },
    [],
  );

  const show = (next: HoverTarget | undefined): void => {
    if (shown.current !== next?.commit.hash) {
      shown.current = next?.commit.hash;
      setTarget(next);
    }
  };

  return {
    target,
    enterRow: (commit, row) => {
      clearTimeout(showTimer.current);
      clearTimeout(hideTimer.current);
      if (shown.current !== commit.hash) {
        showTimer.current = window.setTimeout(() => {
          show({ commit, row });
        }, SHOW_DELAY_MS);
      }
    },
    showFor: (commit, row, returnFocus) => {
      clearTimeout(showTimer.current);
      clearTimeout(hideTimer.current);
      show({ commit, row, returnFocus });
    },
    leave: () => {
      clearTimeout(showTimer.current);
      clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        show(undefined);
      }, HIDE_DELAY_MS);
    },
    enterCard: () => {
      clearTimeout(hideTimer.current);
    },
    hide: () => {
      clearTimeout(showTimer.current);
      clearTimeout(hideTimer.current);
      show(undefined);
    },
  };
}

function SignatureLine({ signature: { name, email, date }, role }: { readonly signature: Signature; readonly role?: string }): JSX.Element {
  return (
    <div>
      <span class="codicon codicon-account" /> <strong title={email}>{name}</strong>
      {role !== undefined && <em> ({role})</em>}, <span class="codicon codicon-history" />{' '}
      <span title={formatDate(date)}>{formatRelativeDate(date)}</span>
    </div>
  );
}

/** A commit's details in a pane docked below the list, which shrinks to make room. */
export function CommitHover({
  target: { commit, row, returnFocus },
  details: { author, committer, message, stats },
  onEnter,
  onLeave,
  onHide,
  onCopyHash,
}: {
  readonly target: HoverTarget;
  readonly details: CommitDetails;
  readonly onEnter: () => void;
  readonly onLeave: () => void;
  readonly onHide: () => void;
  readonly onCopyHash: (hash: string) => void;
}): JSX.Element {
  const pane = useRef<HTMLDivElement>(null);

  // A new target remounts the pane.
  useLayoutEffect(() => {
    row.scrollIntoView({ block: 'nearest' });
    if (returnFocus !== undefined) {
      pane.current?.focus();
    }
  }, [row, returnFocus]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onHide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onHide]);

  return (
    <div
      class="hover"
      ref={pane}
      role="tooltip"
      tabIndex={-1}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      // Holding focus, the pane owns Escape: the view's Escape would also clear the search.
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          returnFocus?.focus();
          onHide();
        }
      }}
    >
      <SignatureLine signature={author} />
      {committer !== undefined && <SignatureLine signature={committer} role={strings.committer} />}
      <div class="message">{message}</div>
      <hr />
      <div>
        {stats.files === 1 ? strings.oneFileChanged : fillPlaceholders(strings.filesChanged, [formatNumber(stats.files)])},{' '}
        <span class="additions">+{formatNumber(stats.added)}</span> <span class="deletions">−{formatNumber(stats.removed)}</span>
      </div>
      {commit.refs.length > 0 && (
        <>
          <hr />
          <div class="refs">
            {commit.refs.map((ref) => (
              <RefBadge key={ref.id} kind={ref.kind} color={ref.color} count={1} name={ref.name} />
            ))}
          </div>
        </>
      )}
      <hr />
      <div class="hash">
        <span class="codicon codicon-git-commit" />
        <span class="full-hash">{commit.hash}</span>
        <button
          type="button"
          class="action codicon codicon-copy"
          title={strings.copyHash}
          aria-label={strings.copyHash}
          onClick={() => {
            onCopyHash(commit.hash);
          }}
        />
      </div>
    </div>
  );
}
