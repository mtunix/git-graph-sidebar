import { describe, expect, it } from 'vitest';
import { parseRowMenuCommand } from '../src/protocol';

const hash = 'a'.repeat(40);
const webview = 'gitGraphSidebar.graph';

describe('parseRowMenuCommand', () => {
  it.each([
    ['a commit row', { webview, webviewSection: 'commit', hash, preventDefaultContextMenuItems: true }, { webview, row: { webviewSection: 'commit', hash } }],
    [
      'a file row',
      { webview, webviewSection: 'file', hash, path: 'dir/a.txt', preventDefaultContextMenuItems: true },
      { webview, row: { webviewSection: 'file', hash, path: 'dir/a.txt' } },
    ],
  ])('reads %s', (_, context, expected) => {
    expect(parseRowMenuCommand(context)).toEqual(expected);
  });

  it.each([
    ['no context, as from a keybinding', undefined],
    ['no view id', { webviewSection: 'commit', hash }],
    ['no hash', { webview, webviewSection: 'commit' }],
    ['a file row without a path', { webview, webviewSection: 'file', hash }],
    ['an unknown section', { webview, webviewSection: 'changes', hash }],
  ])('rejects %s', (_, context) => {
    expect(parseRowMenuCommand(context)).toBeUndefined();
  });
});
