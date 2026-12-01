import type { ChangesRow, FileChange, WebviewStrings } from '../protocol';
import { fillPlaceholders } from './format';
import type { ListedCommit, ViewRow } from './rows';

type LabelStrings = Pick<WebviewStrings, 'incomingChanges' | 'outgoingChanges' | 'added' | 'modified' | 'deleted' | 'renamedFrom'>;

/** A row's accessible name: what the row shows plus what only its hover or badges' tooltips show. */
export function rowLabel(row: ViewRow<ListedCommit>, strings: LabelStrings, formatDate: (date: number) => string): string {
  switch (row.kind) {
    case 'commit': {
      const { subject, author, authorDate } = row.commit;
      const refs = 'refs' in row.commit ? row.commit.refs.map((ref) => ref.name) : [];
      return [subject, author, formatDate(authorDate), ...refs].join(', ');
    }
    case 'changes':
      return `${changesTitle(row.changes, strings)}, ${row.changes.ref}`;
    case 'file':
      return `${row.file.path}, ${fileStatus(row.file, strings)}`;
    case 'folder':
      return row.path;
  }
}

export function changesTitle({ direction }: ChangesRow, strings: Pick<WebviewStrings, 'incomingChanges' | 'outgoingChanges'>): string {
  return direction === 'incoming' ? strings.incomingChanges : strings.outgoingChanges;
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
