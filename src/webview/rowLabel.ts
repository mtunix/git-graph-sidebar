import { shortHash, type ChangesRow, type ComparisonRow, type FileChange, type WebviewStrings } from '../protocol';
import { fillPlaceholders } from './format';
import type { ListedCommit, ViewRow } from './rows';

type LabelStrings = Pick<
  WebviewStrings,
  'incomingChanges' | 'outgoingChanges' | 'added' | 'modified' | 'deleted' | 'renamedFrom' | 'comparison' | 'workingTree' | 'selectedForCompare'
>;

/** A row's accessible name: what the row shows plus what only its hover, badges' tooltips or Select for Compare's icon
 * show. */
export function rowLabel(
  row: ViewRow<ListedCommit>,
  strings: LabelStrings,
  formatDate: (date: number) => string,
  selectedForCompare: string | undefined,
): string {
  switch (row.kind) {
    case 'commit': {
      const { hash, subject, author, authorDate, refs } = row.commit;
      const selected = hash === selectedForCompare ? [strings.selectedForCompare] : [];
      return [subject, author, formatDate(authorDate), ...refs.map((ref) => ref.name), ...selected].join(', ');
    }
    case 'changes':
      return `${changesTitle(row.changes, strings)}, ${row.changes.ref}`;
    case 'comparison':
      return [strings.comparison, ...comparisonSides(row.comparison, strings)].join(', ');
    case 'file':
      return `${row.file.path}, ${fileStatus(row.file, strings)}`;
    case 'folder':
      return row.path;
  }
}

export function changesTitle({ direction }: ChangesRow, strings: Pick<WebviewStrings, 'incomingChanges' | 'outgoingChanges'>): string {
  return direction === 'incoming' ? strings.incomingChanges : strings.outgoingChanges;
}

/** `abc1234 ↔ def5678`, or `abc1234 ↔ Working Tree`. */
export function comparisonTitle({ left, right }: ComparisonRow, strings: Pick<WebviewStrings, 'workingTree'>): string {
  return `${shortHash(left)} ↔ ${right === undefined ? strings.workingTree : shortHash(right)}`;
}

/** Each side by short hash and subject, or Working Tree; the row's hover shows them a line each. */
export function comparisonSides({ left, right, leftSubject, rightSubject }: ComparisonRow, strings: Pick<WebviewStrings, 'workingTree'>): [string, string] {
  return [`${shortHash(left)} ${leftSubject}`, right === undefined ? strings.workingTree : `${shortHash(right)} ${rightSubject ?? ''}`];
}

function fileStatus({ status, oldPath }: FileChange, strings: LabelStrings): string {
  switch (status) {
    case 'A':
      return strings.added;
    case 'M':
      return strings.modified;
    case 'D':
      return strings.deleted;
    case 'R':
      return fillPlaceholders(strings.renamedFrom, [oldPath ?? '']);
  }
}

/** The parent picker's options: each parent's number, from 1, and short hash. */
export function parentLabels(parents: readonly string[], strings: Pick<WebviewStrings, 'parentOption'>): string[] {
  return parents.map((parent, i) => fillPlaceholders(strings.parentOption, [i + 1, shortHash(parent)]));
}
