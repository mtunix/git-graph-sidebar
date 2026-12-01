import { describe, expect, it } from 'vitest';
import { isHostMessage } from '../src/protocol';

describe('isHostMessage', () => {
  it.each<[string, unknown, boolean]>([
    ['a host message', { type: 'revealCommit', hash: 'a'.repeat(40) }, true],
    ['a webview message', { type: 'loadNextPage' }, false],
    ['an inherited property name', { type: 'toString' }, false],
    ['an object without a type', {}, false],
    ['no object', 'rows', false],
  ])('%s', (_, value, expected) => {
    expect(isHostMessage(value)).toBe(expected);
  });
});
