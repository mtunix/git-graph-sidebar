import { posix } from 'node:path';
import * as vscode from 'vscode';
import { toRevisionUri, type DiffRequest } from '../core/revision';
import { shortHash, type ChangesDirection } from '../protocol';

/** `options.selection` places the cursor in the modified side. */
export async function openDiff({ commit, left, right, preview }: DiffRequest, options: Omit<vscode.TextDocumentShowOptions, 'preview'> = {}): Promise<void> {
  const title = vscode.l10n.t('{0} ({1})', posix.basename(right.path), right.direction === undefined ? commitName(commit, right.base) : rangeName(right.direction));
  const showOptions: vscode.TextDocumentShowOptions = { ...options, preview };
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from(toRevisionUri(left)), vscode.Uri.from(toRevisionUri(right)), title, showOptions);
}

/** A commit, or a merge against a parent other than its first as git writes the range: `parent..merge`. */
function commitName(commit: string, parent: string | undefined): string {
  return parent === undefined ? shortHash(commit) : `${shortHash(parent)}..${shortHash(commit)}`;
}

/** As the graph's changes row is titled. */
export function rangeName(direction: ChangesDirection): string {
  return direction === 'incoming' ? vscode.l10n.t('Incoming Changes') : vscode.l10n.t('Outgoing Changes');
}
