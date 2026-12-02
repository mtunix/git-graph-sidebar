import { posix } from 'node:path';
import * as vscode from 'vscode';
import { shortHash, toRevisionUri, type DiffRequest } from '../core/revision';
import type { ChangesDirection } from '../protocol';

/** `options.selection` places the cursor in the modified side. */
export async function openDiff({ commit, left, right, preview }: DiffRequest, options: Omit<vscode.TextDocumentShowOptions, 'preview'> = {}): Promise<void> {
  const title = vscode.l10n.t('{0} ({1})', posix.basename(right.path), right.direction === undefined ? shortHash(commit) : rangeName(right.direction));
  const showOptions: vscode.TextDocumentShowOptions = { ...options, preview };
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from(toRevisionUri(left)), vscode.Uri.from(toRevisionUri(right)), title, showOptions);
}

/** As the graph's changes row is titled. */
export function rangeName(direction: ChangesDirection): string {
  return direction === 'incoming' ? vscode.l10n.t('Incoming Changes') : vscode.l10n.t('Outgoing Changes');
}
