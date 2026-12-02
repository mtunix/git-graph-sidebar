import * as vscode from 'vscode';
import { REVISION_SCHEME } from '../core/revision';
import { openFileHistory } from './fileHistory';
import { GraphViewProvider } from './graphViewProvider';
import { Repositories } from './repositories';
import { revealLine } from './revealLine';
import { ReviewController } from './reviewController';
import { RevisionContentProvider } from './revisionContentProvider';
import { registerRowCommands } from './rowMenus';

/** Returns the provider so smoke tests can observe the view. */
export function activate(context: vscode.ExtensionContext): GraphViewProvider {
  const log = vscode.window.createOutputChannel(vscode.l10n.t('Git Graph Sidebar'), { log: true });
  const review = new ReviewController(log);
  const repositories = new Repositories(log);
  const provider = new GraphViewProvider(context.extensionUri, context.workspaceState, context.globalState, log, review, repositories);
  context.subscriptions.push(
    log,
    repositories,
    ...GraphViewProvider.viewIds.map((id) => vscode.window.registerWebviewViewProvider(id, provider)),
    provider.watchSettings(),
    vscode.workspace.registerTextDocumentContentProvider(REVISION_SCHEME, new RevisionContentProvider()),
    review,
    vscode.commands.registerCommand('gitGraphSidebar.selectRepository', () => repositories.pick()),
    vscode.commands.registerCommand('gitGraphSidebar.selectRefFilter', () => provider.selectRefFilter()),
    vscode.commands.registerCommand('gitGraphSidebar.refresh', () => provider.refresh()),
    vscode.commands.registerCommand('gitGraphSidebar.fetch', () => provider.fetch()),
    vscode.commands.registerCommand('gitGraphSidebar.viewAsTree', () => provider.setFileLayout('tree')),
    vscode.commands.registerCommand('gitGraphSidebar.viewAsList', () => provider.setFileLayout('list')),
    vscode.commands.registerCommand('gitGraphSidebar.nextChange', () => review.next()),
    vscode.commands.registerCommand('gitGraphSidebar.previousChange', () => review.previous()),
    vscode.commands.registerCommand('gitGraphSidebar.openFileHistory', (resource: unknown) => openFileHistory(resource, repositories, provider)),
    vscode.commands.registerCommand('gitGraphSidebar.revealLine', () => revealLine(repositories, provider, log)),
    vscode.commands.registerCommand('gitGraphSidebar.showHover', () => {
      provider.showHover();
    }),
    ...registerRowCommands(provider),
  );
  return provider;
}
