import type { JSX } from 'preact';
import type { BadgeMode, CommitRef } from '../protocol';
import { COLOR_VARIABLES } from './Graph';
import { rowBadges, type RefBadgeModel } from './rowBadges';

const ICONS: Record<CommitRef['kind'], string> = { head: 'target', branch: 'git-branch', remote: 'cloud', tag: 'tag' };

/** A ref pill: icon, a count when it stands for several refs, the name of a single ref. */
export function RefBadge({ kind, color, count, name }: RefBadgeModel): JSX.Element {
  return (
    <div
      class={color === undefined ? 'ref-badge' : 'ref-badge coloured'}
      style={color === undefined ? undefined : { backgroundColor: COLOR_VARIABLES[color] }}
    >
      {count > 1 && <div class="count">{count}</div>}
      <div class={`codicon codicon-${ICONS[kind]}`} />
      {name !== undefined && <div class="description">{name}</div>}
    </div>
  );
}

/** A commit row's badges, after its subject. */
export function RowRefBadges({ refs, mode }: { readonly refs: readonly CommitRef[]; readonly mode: BadgeMode }): JSX.Element | null {
  const badges = rowBadges(refs, mode);
  return badges.length === 0 ? null : (
    <div class="ref-badges">
      {badges.map((badge, i) => (
        <RefBadge key={i} {...badge} />
      ))}
    </div>
  );
}
