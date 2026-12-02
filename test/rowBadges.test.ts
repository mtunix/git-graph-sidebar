import { describe, expect, it } from 'vitest';
import { GraphColor, type CommitRef } from '../src/protocol';
import { rowBadges, type RefBadgeModel } from '../src/webview/rowBadges';

const { foreground1: F1, foreground2: F2, historyItemRef: REF } = GraphColor;

const main: CommitRef = { id: 'refs/heads/main', name: 'main', kind: 'head', color: REF };
const topic: CommitRef = { id: 'refs/heads/topic', name: 'topic', kind: 'branch', color: F1 };
const fix: CommitRef = { id: 'refs/heads/fix', name: 'fix', kind: 'branch', color: F1 };
const v1: CommitRef = { id: 'refs/tags/v1', name: 'v1', kind: 'tag', color: F1 };
const v2: CommitRef = { id: 'refs/tags/v2', name: 'v2', kind: 'tag', color: F2 };
const plain: CommitRef = { id: 'refs/remotes/origin/old', name: 'origin/old', kind: 'remote' };

describe('rowBadges', () => {
  it.each<[string, CommitRef[], RefBadgeModel[]]>([
    ['no badge without refs', [], []],
    ['the first ref by name when coloured', [main], [{ kind: 'head', color: REF, count: 1, name: 'main' }]],
    [
      'the other refs as one badge per colour and kind, with a count',
      [main, topic, fix, v1],
      [
        { kind: 'head', color: REF, count: 1, name: 'main' },
        { kind: 'branch', color: F1, count: 2 },
        { kind: 'tag', color: F1, count: 1 },
      ],
    ],
    ['no name when the first ref is uncoloured', [plain, topic], [{ kind: 'branch', color: F1, count: 1 }]],
    ['no badge for uncoloured refs', [main, plain], [{ kind: 'head', color: REF, count: 1, name: 'main' }]],
    [
      'colours in order of first appearance, kinds within a colour likewise',
      [main, v2, v1, topic, v1],
      [
        { kind: 'head', color: REF, count: 1, name: 'main' },
        { kind: 'tag', color: F2, count: 1 },
        { kind: 'tag', color: F1, count: 2 },
        { kind: 'branch', color: F1, count: 1 },
      ],
    ],
  ])('shows %s', (_, refs, expected) => {
    expect(rowBadges(refs, 'filter')).toEqual(expected);
  });

  it.each<[string, CommitRef[], RefBadgeModel[]]>([
    [
      'uncoloured refs as badges too, grouped in order of first appearance',
      [main, plain, v1, plain],
      [
        { kind: 'head', color: REF, count: 1, name: 'main' },
        { kind: 'remote', color: undefined, count: 2 },
        { kind: 'tag', color: F1, count: 1 },
      ],
    ],
    ['no name for an uncoloured first ref', [plain], [{ kind: 'remote', color: undefined, count: 1 }]],
  ])("with 'all', shows %s", (_, refs, expected) => {
    expect(rowBadges(refs, 'all')).toEqual(expected);
  });
});
