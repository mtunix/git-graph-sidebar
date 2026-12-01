import { describe, expect, it } from 'vitest';
import { LaneLayout, type ISCMHistoryItemRef, type LaneLayoutOptions } from '../src/core/laneLayout';
import { GraphColor } from '../src/protocol';

const { foreground1: F1, foreground2: F2, historyItemRef: REF, historyItemRemoteRef: REMOTE, historyItemBaseRef: BASE } = GraphColor;

const ref = (id: string): ISCMHistoryItemRef => ({ id, name: id });

/** The refs of `b`, second row of a(b, c) → c → b: `b` sits in the first lane, coloured F1; `c`'s lane is F2. */
function refsOfB(refs: readonly ISCMHistoryItemRef[], options: LaneLayoutOptions): readonly ISCMHistoryItemRef[] | undefined {
  const [, , b] = new LaneLayout(options).append([
    { id: 'a', parentIds: ['b', 'c'] },
    { id: 'c', parentIds: ['b'] },
    { id: 'b', parentIds: ['d'], references: refs },
  ]);
  return b?.historyItem.references;
}

describe('LaneLayout refs', () => {
  it.each<[string, ReadonlyMap<string, GraphColor | undefined>, ISCMHistoryItemRef[]]>([
    ['takes its colorMap colour', new Map([['x', REMOTE]]), [{ id: 'x', name: 'x', color: REMOTE }]],
    ['takes its commit node colour when drawn without a colour', new Map([['x', undefined]]), [{ id: 'x', name: 'x', color: F1 }]],
    ['stays uncoloured when not drawn', new Map(), [{ id: 'x', name: 'x' }]],
  ])('a ref %s', (_, colorMap, expected) => {
    expect(refsOfB([ref('x')], { colorMap })).toEqual(expected);
  });

  it('colours a ref on the second lane with that lane', () => {
    const [, c] = new LaneLayout({ colorMap: new Map([['x', undefined]]) }).append([
      { id: 'a', parentIds: ['b', 'c'] },
      { id: 'c', parentIds: ['b'], references: [ref('x')] },
    ]);

    expect(c?.historyItem.references).toEqual([{ id: 'x', name: 'x', color: F2 }]);
  });

  it('colours a drawn ref with the lane its commit leaves on, not the one it arrives on', () => {
    const [, a] = new LaneLayout({
      colorMap: new Map([
        ['current', REF],
        ['x', undefined],
      ]),
    }).append([
      { id: 'z', parentIds: ['a'] },
      { id: 'a', parentIds: ['b'], references: [ref('current'), ref('x')] },
    ]);

    expect(a?.historyItem.references).toEqual([
      { id: 'current', name: 'current', color: REF },
      { id: 'x', name: 'x', color: REF },
    ]);
  });

  it('colours a drawn ref on a lone root commit with the current ref colour', () => {
    const [root] = new LaneLayout({ colorMap: new Map([['x', undefined]]) }).append([{ id: 'r', parentIds: [], references: [ref('x')] }]);

    expect(root?.historyItem.references).toEqual([{ id: 'x', name: 'x', color: REF }]);
  });

  it('sorts current, upstream, base, then coloured refs before uncoloured ones, otherwise keeping their order', () => {
    const colorMap = new Map<string, GraphColor | undefined>([
      ['current', REF],
      ['upstream', REMOTE],
      ['base', BASE],
      ['drawn1', undefined],
      ['drawn2', undefined],
    ]);
    const refs = ['plain1', 'drawn1', 'base', 'plain2', 'upstream', 'drawn2', 'current'].map(ref);

    const sorted = refsOfB(refs, {
      colorMap,
      currentHistoryItemRef: ref('current'),
      currentHistoryItemRemoteRef: ref('upstream'),
      currentHistoryItemBaseRef: ref('base'),
    });

    expect(sorted?.map(({ id }) => id)).toEqual(['current', 'upstream', 'base', 'drawn1', 'drawn2', 'plain1', 'plain2']);
  });
});
