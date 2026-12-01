/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, extensions/git/src/historyProvider.ts
// (_resolveHistoryItemRefs, compareSourceControlHistoryItemRef).

import type { CommitRef } from '../protocol';

const DECORATIONS: readonly [prefix: string, idStart: number, kind: CommitRef['kind']][] = [
  ['HEAD -> refs/heads/', 'HEAD -> '.length, 'head'],
  ['refs/heads/', 0, 'branch'],
  ['refs/remotes/', 0, 'remote'],
  ['tag: refs/tags/', 'tag: '.length, 'tag'],
];

const KIND_ORDER: Record<CommitRef['kind'], number> = { head: 1, branch: 1, remote: 2, tag: 3 };

/** A commit's refs from `git log --decorate=full --format=%D`, branches first, then remote branches, then tags. */
export function parseDecorations(decorations: string): CommitRef[] {
  const refs: CommitRef[] = [];
  // Ref names may contain commas but never spaces.
  for (const decoration of decorations === '' ? [] : decorations.split(', ')) {
    const match = DECORATIONS.find(([prefix]) => decoration.startsWith(prefix));
    // A remote's HEAD is a symbolic ref; remote names may contain slashes.
    if (match === undefined || (match[2] === 'remote' && decoration.endsWith('/HEAD'))) {
      continue;
    }
    const [prefix, idStart, kind] = match;
    refs.push({ id: decoration.slice(idStart), name: decoration.slice(prefix.length), kind });
  }
  return refs.sort((ref1, ref2) => KIND_ORDER[ref1.kind] - KIND_ORDER[ref2.kind] || ref1.name.localeCompare(ref2.name));
}
