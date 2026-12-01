import { posix } from 'node:path';
import * as vscode from 'vscode';
import { shortHash, toRevisionUri, type DiffRequest } from '../core/revision';

/** `options.selection` places the cursor in the modified side. */
export async function openDiff({ commit, left, right, preview }: DiffRequest, options: Omit<vscode.TextDocumentShowOptions, 'preview'> = {}): Promise<void> {
  const title = vscode.l10n.t('{0} ({1})', posix.basename(right.path), shortHash(commit));
  const showOptions: vscode.TextDocumentShowOptions = { ...options, preview };
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from(toRevisionUri(left)), vscode.Uri.from(toRevisionUri(right)), title, showOptions);
}
