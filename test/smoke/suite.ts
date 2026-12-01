import * as assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import type { GraphViewProvider } from '../../src/extension/graphViewProvider';

async function waitFor(condition: () => boolean, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      return false;
    }
    await sleep(100);
  }
  return true;
}

// VS Code adds extension views to Source Control collapsed, so focus expands it first.
async function viewIsShownInSourceControlByDefault(): Promise<void> {
  const extension = vscode.extensions.getExtension<GraphViewProvider>('mtunix.git-graph-sidebar');
  assert.ok(extension);
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  assert.ok(await waitFor(() => extension.isActive && extension.exports.visible), 'view not shown after focus');

  await vscode.commands.executeCommand('workbench.view.explorer');
  assert.ok(await waitFor(() => !extension.exports.visible), 'view still shown in Explorer');

  await vscode.commands.executeCommand('workbench.view.scm');
  assert.ok(await waitFor(() => extension.exports.visible), 'view not shown in Source Control');
}

/** Entry point called by @vscode/test-electron inside the extension host. */
export async function run(): Promise<void> {
  await viewIsShownInSourceControlByDefault();
}
