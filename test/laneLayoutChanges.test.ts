import { describe, expect, it } from 'vitest';
import { LaneLayout, type ISCMHistoryItem, type ISCMHistoryItemRef, type LaneLayoutOptions } from '../src/core/laneLayout';
import { GraphColor } from '../src/protocol';

const current: ISCMHistoryItemRef = { id: 'refs/heads/main', name: 'main', revision: 'l2' };
const remote: ISCMHistoryItemRef = { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'u2' };

const options: LaneLayoutOptions = {
  colorMap: new Map([
    [current.id, GraphColor.historyItemRef],
    [remote.id, GraphColor.historyItemRemoteRef],
  ]),
  currentHistoryItemRef: current,
  currentHistoryItemRemoteRef: remote,
  addIncomingChanges: true,
  addOutgoingChanges: true,
  mergeBase: 'b',
};

function kinds(historyItems: readonly ISCMHistoryItem[]): string[] {
  return new LaneLayout(options).append(historyItems).map((viewModel) => viewModel.kind);
}

describe('LaneLayout incoming/outgoing changes', () => {
  /** main at l2 and origin/main at u2 diverged from b. */
  const diverged: ISCMHistoryItem[] = [
    { id: 'l2', parentIds: ['l1'], references: [current] },
    { id: 'l1', parentIds: ['b'] },
    { id: 'u2', parentIds: ['u1'], references: [remote] },
    { id: 'u1', parentIds: ['b'] },
    { id: 'b', parentIds: ['a'] },
    { id: 'a', parentIds: [] },
  ];

  it.each(diverged.map((_, split) => [split]))('adds them on two pages split at %i like on one page', (split) => {
    const paged = new LaneLayout(options);
    const pages = [...paged.append(diverged.slice(0, split)), ...paged.append(diverged.slice(split))];

    const onePage = new LaneLayout(options).append(diverged);
    expect(onePage.map((viewModel) => viewModel.kind)).toEqual(['outgoing-changes', 'HEAD', 'node', 'node', 'node', 'incoming-changes', 'node', 'node']);
    expect(pages).toEqual(onePage);
  });

  it('adds no incoming changes when the item above the merge base merges it in', () => {
    expect(
      kinds([
        { id: 'u2', parentIds: ['b'], references: [remote] },
        { id: 'm', parentIds: ['b', 'y'] },
        { id: 'b', parentIds: [] },
        { id: 'y', parentIds: [] },
      ]),
    ).toEqual(['node', 'node', 'node', 'node']);
  });

  it('adds no incoming changes when no lane leads to the merge base', () => {
    expect(
      kinds([
        { id: 'x', parentIds: ['y'] },
        { id: 'b', parentIds: [] },
      ]),
    ).toEqual(['node', 'node']);
  });
});
