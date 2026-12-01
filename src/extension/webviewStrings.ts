import * as vscode from 'vscode';
import type { WebviewStrings } from '../protocol';

/** Literal `l10n.t` calls, so the l10n export tool finds every webview string. */
export function webviewStrings(): WebviewStrings {
  return {
    copyHash: vscode.l10n.t('Copy Commit Hash'),
    committer: vscode.l10n.t('Committer'),
    oneFileChanged: vscode.l10n.t('1 file changed'),
    filesChanged: vscode.l10n.t('{0} files changed'),
    incomingChanges: vscode.l10n.t('Incoming Changes'),
    outgoingChanges: vscode.l10n.t('Outgoing Changes'),
  };
}
