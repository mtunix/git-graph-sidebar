import { describe, expect, it } from 'vitest';
import { LaneLayout, type ISCMHistoryItem } from '../src/core/laneLayout';

/**
 * a(b,c) → c(d) → b(e,f) → f(g) → e(g) → d(g) → g(h): three palette colours, lanes merging back.
 */
const history: ISCMHistoryItem[] = [
  { id: 'a', parentIds: ['b', 'c'] },
  { id: 'c', parentIds: ['d'] },
  { id: 'b', parentIds: ['e', 'f'] },
  { id: 'f', parentIds: ['g'] },
  { id: 'e', parentIds: ['g'] },
  { id: 'd', parentIds: ['g'] },
  { id: 'g', parentIds: ['h'] },
];

describe('LaneLayout', () => {
  it.each(history.map((_, split) => [split]))('lays out two pages split at %i like one page', (split) => {
    const paged = new LaneLayout();
    const pages = [...paged.append(history.slice(0, split)), ...paged.append(history.slice(split))];

    expect(pages).toEqual(new LaneLayout().append(history));
  });
});
