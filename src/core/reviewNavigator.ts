import type { ChangesDirection, FileChange } from '../protocol';
import type { Comparison } from './revision';

/** The file of a commit, or of a changes row's range, a review shows. */
export interface ReviewPosition {
  readonly repositoryRoot: string;
  /** The commit, or the range's tip. */
  readonly commit: string;
  readonly direction?: ChangesDirection;
  /** A range's merge base, or a merge's parent other than its first. */
  readonly base?: string;
  readonly path: string;
}

/** A review to open at file `index` of `files`, at its first change. */
export interface ReviewStart extends Comparison {
  readonly repositoryRoot: string;
  /** In sidebar order. */
  readonly files: readonly FileChange[];
  readonly index: number;
}

/** On screen until the next effect other than `none`; an end- or start-of-file hint arms the next press its way. */
export type Hint =
  | { readonly kind: 'endOfFile'; readonly nextPath: string }
  | { readonly kind: 'startOfFile'; readonly previousPath: string }
  | { readonly kind: 'endOfCommit' }
  | { readonly kind: 'startOfCommit' };

/** Change stepping through one commit, positioned in one of its files. */
export interface ReviewState {
  /** The commit's files, in sidebar order. */
  readonly paths: readonly string[];
  readonly index: number;
  /** First line of each change in the current file, ascending; 1-based, modified side. */
  readonly changes: readonly number[];
  readonly cursorLine: number;
  readonly hint: Hint | undefined;
}

/** Where a file is entered: its first change going forward, its last going back. */
export type FileEnd = 'first' | 'last';

export type ReviewCommand =
  | { readonly type: 'next' }
  | { readonly type: 'previous' }
  | { readonly type: 'cursorMoved'; readonly line: number }
  | { readonly type: 'hintTimeout' };

export type ReviewEffect =
  | { readonly type: 'moveCursor'; readonly line: number }
  | { readonly type: 'showHint'; readonly hint: Hint }
  | { readonly type: 'clearHint' }
  /** The caller reads the file's changes and continues with `openAt`. */
  | { readonly type: 'openFile'; readonly index: number; readonly at: FileEnd }
  | { readonly type: 'none' };

export interface ReviewStep {
  readonly state: ReviewState;
  readonly effect: ReviewEffect;
}

export function step(state: ReviewState, command: ReviewCommand): ReviewStep {
  switch (command.type) {
    case 'next':
      return stepNext(state);
    case 'previous':
      return stepPrevious(state);
    case 'cursorMoved':
      return clearHint({ ...state, cursorLine: command.line });
    case 'hintTimeout':
      return clearHint(state);
  }
}

/** Enters file `index` of `paths` at its first or last change. */
export function openAt(paths: readonly string[], index: number, changes: readonly number[], at: FileEnd): ReviewStep {
  const line = (at === 'first' ? changes[0] : changes.at(-1)) ?? 1;
  return { state: { paths, index, changes, cursorLine: line, hint: undefined }, effect: { type: 'moveCursor', line } };
}

/** F7 in the sidebar: the focused file of `paths`, or the first file when the commit itself is focused. */
export function start(paths: readonly string[], focusedPath: string | undefined): ReviewEffect {
  const index = focusedPath === undefined ? 0 : paths.indexOf(focusedPath);
  return index < 0 || index >= paths.length ? { type: 'none' } : { type: 'openFile', index, at: 'first' };
}

function stepNext(state: ReviewState): ReviewStep {
  const { paths, index, changes, cursorLine, hint } = state;
  if (hint?.kind === 'endOfFile') {
    return { state: { ...state, hint: undefined }, effect: { type: 'openFile', index: index + 1, at: 'first' } };
  }
  const line = changes.find((change) => change > cursorLine);
  if (line !== undefined) {
    return moveTo(state, line);
  }
  const nextPath = paths[index + 1];
  return showHint(state, nextPath === undefined ? { kind: 'endOfCommit' } : { kind: 'endOfFile', nextPath });
}

function stepPrevious(state: ReviewState): ReviewStep {
  const { paths, index, changes, cursorLine, hint } = state;
  if (hint?.kind === 'startOfFile') {
    return { state: { ...state, hint: undefined }, effect: { type: 'openFile', index: index - 1, at: 'last' } };
  }
  const line = changes.findLast((change) => change < cursorLine);
  if (line !== undefined) {
    return moveTo(state, line);
  }
  const previousPath = index > 0 ? paths[index - 1] : undefined;
  return showHint(state, previousPath === undefined ? { kind: 'startOfCommit' } : { kind: 'startOfFile', previousPath });
}

function clearHint(state: ReviewState): ReviewStep {
  return { state: { ...state, hint: undefined }, effect: state.hint === undefined ? { type: 'none' } : { type: 'clearHint' } };
}

function moveTo(state: ReviewState, line: number): ReviewStep {
  return { state: { ...state, cursorLine: line, hint: undefined }, effect: { type: 'moveCursor', line } };
}

function showHint(state: ReviewState, hint: Hint): ReviewStep {
  return { state: { ...state, hint }, effect: { type: 'showHint', hint } };
}
