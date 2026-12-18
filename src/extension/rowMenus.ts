import * as vscode from 'vscode';
import { filesOwner, type FilesOwner, type RowMenuContext, type WebviewMessage } from '../protocol';
import type { GraphViewProvider } from './graphViewProvider';

/** `webview/context` menu commands, by the row they act on; package.json contributes the same ids. */
const COMMIT_COMMANDS: Readonly<Record<string, (hash: string) => WebviewMessage>> = {
  'gitGraphSidebar.copyCommitHash': (hash) => ({ type: 'copyHash', hash }),
  'gitGraphSidebar.copyCommitMessage': (hash) => ({ type: 'copyMessage', hash }),
  'gitGraphSidebar.openCommitOnRemote': (hash) => ({ type: 'openCommitOnRemote', hash }),
  'gitGraphSidebar.selectForCompare': (hash) => ({ type: 'selectForCompare', hash }),
  'gitGraphSidebar.compareWithSelected': (hash) => ({ type: 'compareWithSelected', hash }),
  'gitGraphSidebar.compareWithWorkingTree': (hash) => ({ type: 'compareWithWorkingTree', hash }),
};
const FILE_COMMANDS: Readonly<Record<string, (owner: FilesOwner, path: string) => WebviewMessage>> = {
  'gitGraphSidebar.openFileAtRevision': (owner, path) => ({ type: 'openFile', ...owner, path, at: 'revision' }),
  'gitGraphSidebar.openCurrentFile': (owner, path) => ({ type: 'openFile', ...owner, path, at: 'workingTree' }),
  'gitGraphSidebar.revealFileInExplorer': (owner, path) => ({ type: 'revealFile', ...owner, path }),
  'gitGraphSidebar.copyRelativePath': (owner, path) => ({ type: 'copyPath', ...owner, path }),
};

export function registerRowCommands(provider: GraphViewProvider): vscode.Disposable[] {
  const register = (id: string, toMessage: (row: RowMenuContext) => WebviewMessage | undefined): vscode.Disposable =>
    vscode.commands.registerCommand(id, (context: unknown) => provider.handleRowCommand(context, toMessage));
  return [
    ...Object.entries(COMMIT_COMMANDS).map(([id, toMessage]) => register(id, (row) => (row.webviewSection === 'commit' ? toMessage(row.hash) : undefined))),
    ...Object.entries(FILE_COMMANDS).map(([id, toMessage]) =>
      register(id, (row) => (row.webviewSection === 'file' ? toMessage(filesOwner(row), row.path) : undefined)),
    ),
  ];
}
