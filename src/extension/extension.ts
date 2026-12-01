import * as vscode from 'vscode';
import { GraphViewProvider } from './graphViewProvider';

/** Returns the provider so smoke tests can observe the view. */
export function activate(context: vscode.ExtensionContext): GraphViewProvider {
  const log = vscode.window.createOutputChannel(vscode.l10n.t('Git Graph Sidebar'), { log: true });
  const provider = new GraphViewProvider(context.extensionUri, log);
  context.subscriptions.push(log, vscode.window.registerWebviewViewProvider(GraphViewProvider.viewId, provider));
  return provider;
}
