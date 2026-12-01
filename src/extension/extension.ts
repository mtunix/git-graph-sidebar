import * as vscode from 'vscode';
import { REVISION_SCHEME } from '../core/revision';
import { GraphViewProvider } from './graphViewProvider';
import { RevisionContentProvider } from './revisionContentProvider';

/** Returns the provider so smoke tests can observe the view. */
export function activate(context: vscode.ExtensionContext): GraphViewProvider {
  const log = vscode.window.createOutputChannel(vscode.l10n.t('Git Graph Sidebar'), { log: true });
  const provider = new GraphViewProvider(context.extensionUri, log);
  context.subscriptions.push(
    log,
    vscode.window.registerWebviewViewProvider(GraphViewProvider.viewId, provider),
    vscode.workspace.registerTextDocumentContentProvider(REVISION_SCHEME, new RevisionContentProvider()),
  );
  return provider;
}
