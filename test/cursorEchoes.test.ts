import { describe, expect, it } from 'vitest';
import { CursorEchoes } from '../src/extension/cursorEchoes';

describe('CursorEchoes', () => {
  it('owes the selection event of each move, in order', () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);
    echoes.expect('a', 8);

    expect([echoes.owes('a', 2), echoes.owes('a', 8), echoes.owes('a', 8)]).toEqual([true, true, false]);
  });

  it("owes a later move's event that came first, and no longer the earlier one's", () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);
    echoes.expect('a', 8);

    expect([echoes.owes('a', 8), echoes.owes('a', 2)]).toEqual([true, false]);
  });

  it("owes no event of the user's, and forgets the document's moves", () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);

    expect([echoes.owes('a', 5), echoes.owes('a', 2)]).toEqual([false, false]);
  });

  it("keeps another document's moves", () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);

    expect([echoes.owes('b', 5), echoes.owes('a', 2)]).toEqual([false, true]);
  });
});
