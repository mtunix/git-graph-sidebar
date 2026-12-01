import { describe, expect, it } from 'vitest';
import { recallSearch, type Recall } from '../src/webview/searchRecall';

/** The texts a run of key presses shows, undefined where the text stays; `changes[i]`, when not empty, is the history at press i. */
function press(keys: readonly ('↑' | '↓')[], history: readonly string[], text: string, changes: readonly (readonly string[])[] = []): (string | undefined)[] {
  let recall: Recall | undefined;
  let shown = text;
  return keys.map((key, i) => {
    const current = changes[i] ?? [];
    const next = recallSearch(recall, current.length > 0 ? current : history, shown, key === '↑' ? 'older' : 'newer');
    if (next === undefined) {
      return undefined;
    }
    recall = next.recall;
    shown = next.text;
    return shown;
  });
}

describe('recallSearch', () => {
  it.each<[string, readonly ('↑' | '↓')[], readonly string[], string, (string | undefined)[]]>([
    ['↑ recalls nothing from an empty history', ['↑'], [], 'x', [undefined]],
    ['↑ recalls ever older queries, stopping at the oldest', ['↑', '↑', '↑'], ['b', 'a'], 'x', ['b', 'a', undefined]],
    ['↓ goes back to newer queries, then to the typed text', ['↑', '↑', '↓', '↓', '↓'], ['b', 'a'], 'x', ['b', 'a', 'b', 'x', undefined]],
    ['↓ without a recall does nothing', ['↓'], ['b'], 'x', [undefined]],
    ['↑ skips the query the box already shows', ['↑'], ['b', 'a'], 'b', ['a']],
  ])('%s', (_, keys, history, text, expected) => {
    expect(press(keys, history, text)).toEqual(expected);
  });

  it('steps through the history as it was at the first ↑, though the recalled search reorders it', () => {
    const afterSearchingA = ['a', 'b'];

    expect(press(['↑', '↑', '↓'], ['b', 'a'], 'x', [[], [], afterSearchingA])).toEqual(['b', 'a', 'b']);
  });

  it('starts over from the newest query once the text changed', () => {
    const first = recallSearch(undefined, ['b', 'a'], 'x', 'older');
    expect(first?.text).toBe('b');

    const next = recallSearch(first?.recall, ['b', 'a'], 'typed', 'older');

    expect(next?.text).toBe('b');
    expect(recallSearch(next?.recall, ['b', 'a'], 'b', 'newer')?.text).toBe('typed');
  });
});
