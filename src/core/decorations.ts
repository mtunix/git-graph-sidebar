/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, extensions/git/src/historyProvider.ts
// (_resolveHistoryItemRefs, compareSourceControlHistoryItemRef).

import type { CommitRef } from '../protocol';
import { shortRef } from './refs';

const HEAD_PREFIX = 'HEAD -> ';
const TAG_PREFIX = 'tag: ';

const KIND_ORDER: Record<CommitRef['kind'], number> = { head: 1, branch: 1, remote: 2, tag: 3 };

/** A commit's refs from `git log --decorate=full --format=%D`, branches first, then remote branches, then tags. */
export function parseDecorations(decorations: string): CommitRef[] {
  const refs: CommitRef[] = [];
  // Ref names may contain commas but never spaces.
  for (const decoration of decorations === '' ? [] : decorations.split(', ')) {
    const head = decoration.startsWith(HEAD_PREFIX);
    const id = head ? decoration.slice(HEAD_PREFIX.length) : decoration.startsWith(TAG_PREFIX) ? decoration.slice(TAG_PREFIX.length) : decoration;
    const ref = shortRef(id);
    // A remote's HEAD is a symbolic ref; remote names may contain slashes.
    if (ref === undefined || (ref.kind === 'remote' && id.endsWith('/HEAD'))) {
      continue;
    }
    refs.push({ id, name: ref.name, kind: head ? 'head' : ref.kind });
  }
  return refs.sort((ref1, ref2) => KIND_ORDER[ref1.kind] - KIND_ORDER[ref2.kind] || ref1.name.localeCompare(ref2.name));
}
