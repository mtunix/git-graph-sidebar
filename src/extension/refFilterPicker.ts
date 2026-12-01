import * as vscode from 'vscode';
import { selectRefs, type HistoryRef, type RepositoryRefs } from '../core/refs';
import type { RefFilter } from '../protocol';
import { exclusiveSelection } from './exclusiveSelection';

const GROUPS: readonly { readonly kinds: readonly HistoryRef['kind'][]; readonly label: string; readonly icon: string }[] = [
  { kinds: ['head', 'branch'], label: vscode.l10n.t('Branches'), icon: 'git-branch' },
  { kinds: ['remote'], label: vscode.l10n.t('Remote Branches'), icon: 'cloud' },
  { kinds: ['tag'], label: vscode.l10n.t('Tags'), icon: 'tag' },
];

/** Multi-select of Auto, All and refs; Auto and All each exclude every other choice. Undefined when dismissed. */
export function pickRefFilter(refs: RepositoryRefs, filter: RefFilter): Promise<RefFilter | undefined> {
  const auto: vscode.QuickPickItem = {
    label: vscode.l10n.t('Auto'),
    description: selectRefs(refs, 'auto')
      .map((ref) => ref.name)
      .join(', '),
  };
  const all: vscode.QuickPickItem = { label: vscode.l10n.t('All') };
  const refByItem = new Map<vscode.QuickPickItem, HistoryRef>();
  const items: vscode.QuickPickItem[] = [auto, all];
  for (const group of GROUPS) {
    const groupRefs = refs.all.filter((ref) => group.kinds.includes(ref.kind));
    if (groupRefs.length > 0) {
      items.push({ label: group.label, kind: vscode.QuickPickItemKind.Separator });
    }
    for (const ref of groupRefs) {
      const item: vscode.QuickPickItem = { label: ref.name, iconPath: new vscode.ThemeIcon(group.icon) };
      refByItem.set(item, ref);
      items.push(item);
    }
  }

  const picker = vscode.window.createQuickPick();
  picker.title = vscode.l10n.t('Ref Filter');
  picker.placeholder = vscode.l10n.t('Choose the refs the graph draws');
  picker.canSelectMany = true;
  picker.matchOnDescription = true;
  picker.items = items;
  if (filter === 'auto' || filter === 'all') {
    picker.selectedItems = [filter === 'auto' ? auto : all];
  } else {
    picker.selectedItems = [...refByItem].filter(([, ref]) => filter.includes(ref.id)).map(([item]) => item);
  }

  let selected = picker.selectedItems;
  picker.onDidChangeSelection((selection) => {
    selected = exclusiveSelection(selected, selection, [auto, all]);
    if (selected.length !== selection.length) {
      picker.selectedItems = selected;
    }
  });

  return new Promise((resolve) => {
    picker.onDidAccept(() => {
      const ids = picker.selectedItems.flatMap((item) => refByItem.get(item)?.id ?? []);
      resolve(picker.selectedItems.includes(all) ? 'all' : ids.length > 0 ? ids : 'auto');
      picker.hide();
    });
    picker.onDidHide(() => {
      resolve(undefined);
      picker.dispose();
    });
    picker.show();
  });
}
