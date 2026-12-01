import * as assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { REVISION_SCHEME } from '../../src/core/revision';
import type { GraphViewProvider } from '../../src/extension/graphViewProvider';
import type { GitExtension } from '../../src/extension/vendor/git';
import { FixtureRepo } from '../fixture';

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

function graphExtension(): vscode.Extension<GraphViewProvider> {
  const extension = vscode.extensions.getExtension<GraphViewProvider>('mtunix.git-graph-sidebar');
  assert.ok(extension);
  return extension;
}

// VS Code adds extension views to Source Control collapsed, so focus expands it first.
async function viewIsShownInSourceControlByDefault(): Promise<void> {
  const extension = graphExtension();
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  assert.ok(await waitFor(() => extension.isActive && extension.exports.visible), 'view not shown after focus');

  await vscode.commands.executeCommand('workbench.view.explorer');
  assert.ok(await waitFor(() => !extension.exports.visible), 'view still shown in Explorer');

  await vscode.commands.executeCommand('workbench.view.scm');
  assert.ok(await waitFor(() => extension.exports.visible), 'view not shown in Source Control');
}

// Posts the message the webview's click handler posts. The launch opens no folder, so the view resolved by the
// test above waits for the first repository built-in Git opens: this fixture.
async function clickingAFileOpensAPreviewDiff(): Promise<void> {
  const repo = await FixtureRepo.create();
  const path = 'dir #1/a b?.txt';
  try {
    await repo.commit('add', { files: { [path]: 'old\n' } });
    const hash = await repo.commit('edit', { files: { [path]: 'new\n' } });
    const git = vscode.extensions.getExtension<GitExtension>('vscode.git');
    assert.ok(git);
    await git.exports.getAPI(1).openRepository(vscode.Uri.file(repo.path));

    await graphExtension().exports.handleMessage({ type: 'openDiff', hash, path, preview: true });

    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab?.input instanceof vscode.TabInputTextDiff, 'no diff tab opened');
    assert.equal(tab.isPreview, true);
    assert.equal(tab.input.original.scheme, REVISION_SCHEME);
    assert.equal(tab.input.modified.scheme, REVISION_SCHEME);
    // Restored tabs come back from the URI's string form.
    const restored = vscode.Uri.parse(tab.input.modified.toString());
    assert.equal((await vscode.workspace.openTextDocument(restored)).getText(), 'new\n');

    const elsewhere = restored.with({ query: new URLSearchParams({ repository: '/', revision: hash }).toString() });
    await assert.rejects(Promise.resolve(vscode.workspace.openTextDocument(elsewhere)), /Not a repository open in Git/);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repo.dispose();
  }
}

/** Entry point called by @vscode/test-electron inside the extension host. */
export async function run(): Promise<void> {
  await viewIsShownInSourceControlByDefault();
  await clickingAFileOpensAPreviewDiff();
}
