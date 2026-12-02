import { describe, expect, it } from 'vitest';
import { CursorEchoes } from '../src/extension/cursorEchoes';

describe('CursorEchoes', () => {
  it('takes the selection event of each move, in order', () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);
    echoes.expect('a', 8);

    expect([echoes.isEchoOrOlder('a', 2), echoes.isEchoOrOlder('a', 8), echoes.isEchoOrOlder('a', 8)]).toEqual([true, true, false]);
  });

  it("takes a later move's event that came first, and no longer the earlier one's", () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);
    echoes.expect('a', 8);

    expect([echoes.isEchoOrOlder('a', 8), echoes.isEchoOrOlder('a', 2)]).toEqual([true, false]);
  });

  it('takes an event before a pending move for an older one, and still owes the move', () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);

    expect([echoes.isEchoOrOlder('a', 1), echoes.isEchoOrOlder('a', 2), echoes.isEchoOrOlder('a', 5)]).toEqual([true, true, false]);
  });

  it("takes no event of a document without a pending move, keeping another document's", () => {
    const echoes = new CursorEchoes();
    echoes.expect('a', 2);

    expect([echoes.isEchoOrOlder('b', 5), echoes.isEchoOrOlder('a', 2)]).toEqual([false, true]);
  });
});
