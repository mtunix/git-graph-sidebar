import { describe, expect, it } from 'vitest';
import { openAt, start, step, type FileEnd, type ReviewCommand, type ReviewEffect, type ReviewState } from '../src/core/reviewNavigator';

const next: ReviewCommand = { type: 'next' };
const previous: ReviewCommand = { type: 'previous' };
const timeout: ReviewCommand = { type: 'hintTimeout' };
const movedTo = (line: number): ReviewCommand => ({ type: 'cursorMoved', line });

const endOfFile = { kind: 'endOfFile', nextPath: 'c.ts' } as const;
const startOfFile = { kind: 'startOfFile', previousPath: 'a.ts' } as const;
const endOfCommit = { kind: 'endOfCommit' } as const;
const startOfCommit = { kind: 'startOfCommit' } as const;

/** File 1 of a.ts, b.ts, c.ts, with changes starting at lines 3 and 10. */
function at(overrides: Partial<ReviewState>): ReviewState {
  return { paths: ['a.ts', 'b.ts', 'c.ts'], index: 1, changes: [3, 10], cursorLine: 1, hint: undefined, ...overrides };
}

describe('step', () => {
  it.each<[string, ReviewState, ReviewCommand, ReviewEffect, Partial<ReviewState>]>([
    ['next moves to the first change below the cursor', at({ cursorLine: 1 }), next, { type: 'moveCursor', line: 3 }, { cursorLine: 3 }],
    ['next from a change moves to the following one', at({ cursorLine: 3 }), next, { type: 'moveCursor', line: 10 }, { cursorLine: 10 }],
    ['next from inside a change moves to the following one', at({ cursorLine: 5 }), next, { type: 'moveCursor', line: 10 }, { cursorLine: 10 }],
    ['previous moves to the last change above the cursor', at({ cursorLine: 12 }), previous, { type: 'moveCursor', line: 10 }, { cursorLine: 10 }],
    ['previous from inside a change moves to its start', at({ cursorLine: 5 }), previous, { type: 'moveCursor', line: 3 }, { cursorLine: 3 }],

    ['next at the last change shows and arms the end-of-file hint', at({ cursorLine: 10 }), next, { type: 'showHint', hint: endOfFile }, { cursorLine: 10, hint: endOfFile }],
    ['next again while armed opens the next file at its first change', at({ cursorLine: 10, hint: endOfFile }), next, { type: 'openFile', index: 2, at: 'first' }, { hint: undefined }],
    ['next in a file without changes shows the end-of-file hint', at({ changes: [] }), next, { type: 'showHint', hint: endOfFile }, { hint: endOfFile }],

    ['previous at the first change shows and arms the start-of-file hint', at({ cursorLine: 3 }), previous, { type: 'showHint', hint: startOfFile }, { cursorLine: 3, hint: startOfFile }],
    ['previous again while armed opens the previous file at its last change', at({ cursorLine: 3, hint: startOfFile }), previous, { type: 'openFile', index: 0, at: 'last' }, { hint: undefined }],
    ['previous in a file without changes shows the start-of-file hint', at({ changes: [] }), previous, { type: 'showHint', hint: startOfFile }, { hint: startOfFile }],

    ['next in the opposite direction of an armed hint steps within the file', at({ cursorLine: 3, hint: startOfFile }), next, { type: 'moveCursor', line: 10 }, { cursorLine: 10, hint: undefined }],
    ['previous in the opposite direction of an armed hint steps within the file', at({ cursorLine: 10, hint: endOfFile }), previous, { type: 'moveCursor', line: 3 }, { cursorLine: 3, hint: undefined }],

    ['next at the last change of the last file shows the end-of-commit hint', at({ index: 2, cursorLine: 10 }), next, { type: 'showHint', hint: endOfCommit }, { index: 2, hint: endOfCommit }],
    ['next again at the end of the commit stays there', at({ index: 2, cursorLine: 10, hint: endOfCommit }), next, { type: 'showHint', hint: endOfCommit }, { index: 2, hint: endOfCommit }],
    ['previous at the first change of the first file shows the start-of-commit hint', at({ index: 0, cursorLine: 3 }), previous, { type: 'showHint', hint: startOfCommit }, { index: 0, hint: startOfCommit }],
    ['previous again at the start of the commit stays there', at({ index: 0, cursorLine: 3, hint: startOfCommit }), previous, { type: 'showHint', hint: startOfCommit }, { index: 0, hint: startOfCommit }],

    ['a cursor move clears and disarms the hint', at({ cursorLine: 10, hint: endOfFile }), movedTo(11), { type: 'clearHint' }, { cursorLine: 11, hint: undefined }],
    ['a cursor move clears the end-of-commit hint', at({ index: 2, cursorLine: 10, hint: endOfCommit }), movedTo(4), { type: 'clearHint' }, { cursorLine: 4, hint: undefined }],
    ['a cursor move without a hint only tracks the line', at({ cursorLine: 1 }), movedTo(4), { type: 'none' }, { cursorLine: 4 }],
    ['a cursor move along the same line also disarms', at({ cursorLine: 10, hint: endOfFile }), movedTo(10), { type: 'clearHint' }, { cursorLine: 10, hint: undefined }],

    ['the timeout clears and disarms the hint', at({ cursorLine: 10, hint: endOfFile }), timeout, { type: 'clearHint' }, { cursorLine: 10, hint: undefined }],
    ['the timeout without a hint does nothing', at({ cursorLine: 10 }), timeout, { type: 'none' }, { cursorLine: 10 }],
  ])('%s', (_, before, command, effect, after) => {
    expect(step(before, command)).toEqual({ effect, state: { ...before, ...after } });
  });

  it('next after a disarming cursor move steps within the file instead of opening the next file', () => {
    const { state } = step(at({ cursorLine: 10, hint: endOfFile }), movedTo(2));

    expect(step(state, next).effect).toEqual({ type: 'moveCursor', line: 3 });
  });
});

describe('openAt', () => {
  it.each<[string, readonly number[], FileEnd, number]>([
    ['its first change', [3, 10], 'first', 3],
    ['its last change', [3, 10], 'last', 10],
    ['line 1 without changes', [], 'first', 1],
    ['line 1 without changes, from the end', [], 'last', 1],
  ])('starts a file at %s', (_, changes, where, line) => {
    expect(openAt(['a.ts', 'b.ts'], 1, changes, where)).toEqual({
      effect: { type: 'moveCursor', line },
      state: { paths: ['a.ts', 'b.ts'], index: 1, changes, cursorLine: line, hint: undefined },
    });
  });
});

describe('start', () => {
  it.each<[string, string | undefined, ReviewEffect]>([
    ['the first file from a focused commit', undefined, { type: 'openFile', index: 0, at: 'first' }],
    ['a focused file at its first change', 'b.ts', { type: 'openFile', index: 1, at: 'first' }],
    ['nothing from a file the commit does not change', 'z.ts', { type: 'none' }],
  ])('opens %s', (_, path, effect) => {
    expect(start(['a.ts', 'b.ts', 'c.ts'], path)).toEqual(effect);
  });

  it('opens nothing for a commit without files', () => {
    expect(start([], undefined)).toEqual({ type: 'none' });
  });
});
