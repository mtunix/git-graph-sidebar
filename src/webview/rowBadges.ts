/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, src/vs/workbench/contrib/scm/browser/scmHistoryViewPane.ts
// (HistoryItemRenderer._renderBadges).

import type { BadgeMode, CommitRef, GraphColor } from '../protocol';

/** One badge: a ref's icon and colour, the number of refs it stands for, and the name of a single ref. */
export interface RefBadgeModel {
  readonly kind: CommitRef['kind'];
  readonly color: GraphColor | undefined;
  readonly count: number;
  readonly name?: string;
}

/** A row's badges: the first ref by name if coloured, then one badge per colour and kind; uncoloured refs only with `all`. */
export function rowBadges(refs: readonly CommitRef[], mode: BadgeMode): RefBadgeModel[] {
  const badges: RefBadgeModel[] = [];
  const [first, ...rest] = refs;
  if (first?.color !== undefined) {
    badges.push({ kind: first.kind, color: first.color, count: 1, name: first.name });
  }
  const counts = new Map<GraphColor | undefined, Map<CommitRef['kind'], number>>();
  for (const { color, kind } of first?.color === undefined ? refs : rest) {
    if (color !== undefined || mode === 'all') {
      const byKind = counts.get(color) ?? new Map<CommitRef['kind'], number>();
      counts.set(color, byKind.set(kind, (byKind.get(kind) ?? 0) + 1));
    }
  }
  for (const [color, byKind] of counts) {
    for (const [kind, count] of byKind) {
      badges.push({ kind, color, count });
    }
  }
  return badges;
}
