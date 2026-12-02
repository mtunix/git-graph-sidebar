import { relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { pathSearch } from '../core/searchQuery';
import type { GraphViewProvider } from './graphViewProvider';
import type { Repositories } from './repositories';

/** Open File History in Git Graph: the Explorer and editor menus pass the file or folder first. */
export async function openFileHistory(resource: unknown, repositories: Repositories, provider: GraphViewProvider): Promise<void> {
  if (!(resource instanceof vscode.Uri)) {
    throw new Error(`Unsupported file history resource: ${String(resource)}`);
  }
  await repositories.ready;
  const root = repositories.rootOf(resource);
  if (root === undefined) {
    void vscode.window.showInformationMessage(vscode.l10n.t('{0} is in no open Git repository.', resource.fsPath));
    return;
  }
  const path = relative(root, resource.fsPath).split(sep).join('/');
  const query = pathSearch(path);
  if (query === undefined) {
    void vscode.window.showInformationMessage(vscode.l10n.t("{0}: a search can't hold a path with a double quote.", path));
    return;
  }
  await provider.showSearch(root, query);
}
