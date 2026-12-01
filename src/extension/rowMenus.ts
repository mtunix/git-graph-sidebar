import * as vscode from 'vscode';
import type { RowMenuContext, WebviewMessage } from '../protocol';
import type { GraphViewProvider } from './graphViewProvider';

/** `webview/context` menu commands, by the row they act on; package.json contributes the same ids. */
const COMMIT_COMMANDS: Readonly<Record<string, (hash: string) => WebviewMessage>> = {
  'gitGraphSidebar.copyCommitHash': (hash) => ({ type: 'copyHash', hash }),
  'gitGraphSidebar.copyCommitMessage': (hash) => ({ type: 'copyMessage', hash }),
  'gitGraphSidebar.openCommitOnRemote': (hash) => ({ type: 'openCommitOnRemote', hash }),
};
const FILE_COMMANDS: Readonly<Record<string, (hash: string, path: string) => WebviewMessage>> = {
  'gitGraphSidebar.openFileAtRevision': (hash, path) => ({ type: 'openFile', hash, path, at: 'revision' }),
  'gitGraphSidebar.openCurrentFile': (hash, path) => ({ type: 'openFile', hash, path, at: 'workingTree' }),
  'gitGraphSidebar.revealFileInExplorer': (hash, path) => ({ type: 'revealFile', hash, path }),
  'gitGraphSidebar.copyRelativePath': (hash, path) => ({ type: 'copyPath', hash, path }),
};

export function registerRowCommands(provider: GraphViewProvider): vscode.Disposable[] {
  const register = (id: string, toMessage: (row: RowMenuContext) => WebviewMessage | undefined): vscode.Disposable =>
    vscode.commands.registerCommand(id, (context: unknown) => provider.handleRowCommand(context, toMessage));
  return [
    ...Object.entries(COMMIT_COMMANDS).map(([id, toMessage]) => register(id, (row) => toMessage(row.hash))),
    ...Object.entries(FILE_COMMANDS).map(([id, toMessage]) =>
      register(id, (row) => (row.webviewSection === 'file' ? toMessage(row.hash, row.path) : undefined)),
    ),
  ];
}
