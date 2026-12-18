import { describe, expect, it } from 'vitest';
import { filesOwner, isHostMessage, type FilesOwner, type RowMenuContext } from '../src/protocol';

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

describe('filesOwner', () => {
  const hash = 'a'.repeat(40);
  const parent = 'b'.repeat(40);

  it.each<[string, RowMenuContext, FilesOwner]>([
    ['a commit', { webviewSection: 'file', hash, path: 'a.txt' }, { hash }],
    ["a merge's chosen parent", { webviewSection: 'file', hash, parent, path: 'a.txt' }, { hash, parent }],
    ['a range', { webviewSection: 'file', direction: 'incoming', path: 'a.txt' }, { direction: 'incoming' }],
    ['a Comparison', { webviewSection: 'file', left: hash, right: parent, path: 'a.txt' }, { left: hash, right: parent }],
    ['a Comparison with the working tree', { webviewSection: 'file', left: hash, path: 'a.txt' }, { left: hash }],
  ])('keeps %s of a file row, without the rest of it', (_, row, expected) => {
    expect(filesOwner(row)).toEqual(expected);
  });
});
