import * as assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { REVISION_SCHEME, toDiffRequest } from '../../src/core/revision';
import { openDiff, type GraphViewProvider } from '../../src/extension/graphViewProvider';
import type { GitExtension } from '../../src/extension/vendor/git';
import { FixtureRepo, TEN_LINES } from '../fixture';
import { evaluate, pressFunctionKey } from './devtools';

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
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

// Global target: the launch opens no folder. The workbench applies `when` clauses after `update` resolves, so each
// step waits for the shown view to go before opening the next one.
async function viewMovesWithTheLocationSetting(): Promise<void> {
  const extension = graphExtension();
  const settings = vscode.workspace.getConfiguration('gitGraphSidebar');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  assert.ok(await waitFor(() => extension.exports.visible), 'view not shown in Source Control');
  try {
    await settings.update('location', 'activityBar', vscode.ConfigurationTarget.Global);
    assert.ok(await waitFor(() => !extension.exports.visible), 'view still shown in Source Control');
    assert.ok(await waitFor(() => partHasAction('activitybar', 'Git Graph')), 'Activity Bar entry not shown');
    await vscode.commands.executeCommand('workbench.view.extension.gitGraphSidebar');
    assert.ok(await waitFor(() => extension.exports.visible), 'view not shown in its Activity Bar container');
    assert.ok(await waitFor(() => partHasAction('sidebar', 'Ref Filter')), 'Ref Filter action not shown in its Activity Bar container');
  } finally {
    await settings.update('location', undefined, vscode.ConfigurationTarget.Global);
  }
  assert.ok(await waitFor(() => !extension.exports.visible), 'view still shown in its Activity Bar container');
  assert.ok(await waitFor(async () => !(await partHasAction('activitybar', 'Git Graph'))), 'unused Activity Bar container still shown');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  assert.ok(await waitFor(() => extension.exports.visible), 'view not back in Source Control');
}

async function partHasAction(part: 'activitybar' | 'sidebar', label: string): Promise<boolean> {
  const labels = await evaluate(`[...document.querySelectorAll('.part.${part} .action-label')].map((e) => e.getAttribute('aria-label'))`);
  return Array.isArray(labels) && labels.includes(label);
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

async function visibleEditor(matches: (uri: vscode.Uri) => boolean): Promise<vscode.TextEditor> {
  let editor: vscode.TextEditor | undefined;
  await waitFor(() => (editor = vscode.window.visibleTextEditors.find((e) => matches(e.document.uri))) !== undefined);
  assert.ok(editor, 'editor not shown');
  return editor;
}

async function cursorReaches(editor: vscode.TextEditor, line: number): Promise<void> {
  assert.ok(await waitFor(() => editor.selection.active.line === line), `cursor on ${String(editor.selection.active.line)}, not ${String(line)}`);
}

// Real key presses: only the keybinding service evaluates the `when` clauses.
async function f7StepsOnlyInExtensionDiffs(): Promise<void> {
  const repo = await FixtureRepo.create();
  try {
    const parent = await repo.commit('add', { files: { 'a.txt': TEN_LINES, 'b.txt': TEN_LINES } });
    const hash = await repo.commit('edit', {
      files: { 'a.txt': TEN_LINES.replace('l2', 'L2').replace('l8', 'L8'), 'b.txt': TEN_LINES.replace('l5', 'L5') },
    });
    const git = vscode.extensions.getExtension<GitExtension>('vscode.git');
    assert.ok(git);
    await git.exports.getAPI(1).openRepository(vscode.Uri.file(repo.path));
    const revisionOf = (path: string) => (uri: vscode.Uri) => uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(hash);

    // The view's session belongs to the first test's repository, so the diff opens the way the session opens it.
    await openDiff(toDiffRequest(repo.path, hash, parent, { status: 'M', path: 'a.txt' }, true));
    const a = await visibleEditor(revisionOf('/a.txt'));
    a.selection = new vscode.Selection(0, 0, 0, 0);
    await pressFunctionKey(7);
    await cursorReaches(a, 1);
    await pressFunctionKey(5, { alt: true });
    await cursorReaches(a, 7);
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    const b = await visibleEditor(revisionOf('/b.txt'));
    await cursorReaches(b, 4);
    const group = vscode.window.tabGroups.activeTabGroup;
    assert.deepEqual(
      group.tabs.map((tab) => tab.isPreview),
      [true],
      'next file not opened in the same preview tab',
    );
    await pressFunctionKey(7, { shift: true }); // Start-of-file hint.
    await pressFunctionKey(5, { shift: true, alt: true });
    await cursorReaches(await visibleEditor(revisionOf('/a.txt')), 7);

    await writeFile(join(repo.path, 'left.txt'), TEN_LINES);
    await writeFile(join(repo.path, 'right.txt'), TEN_LINES.replace('l5', 'L5'));
    const right = vscode.Uri.file(join(repo.path, 'right.txt'));
    await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(join(repo.path, 'left.txt')), right);
    const plain = await visibleEditor((uri) => uri.toString() === right.toString());
    plain.selection = new vscode.Selection(0, 0, 0, 0);
    // VS Code's Go to Next Change; it does nothing until the diff editor has computed the diff.
    for (let tries = 0; tries < 40 && plain.selection.active.line !== 4; tries++) {
      await pressFunctionKey(5, { alt: true });
      await sleep(250);
    }
    assert.equal(plain.selection.active.line, 4, 'Alt+F5 did not reach VS Code in a diff of another scheme');
    // Onto the empty last line: word highlighting claims F7 while the cursor is on a word.
    plain.selection = new vscode.Selection(10, 0, 10, 0);
    await sleep(500);
    await pressFunctionKey(7); // VS Code's accessible diff viewer, which takes focus.
    let focused: unknown;
    for (let tries = 0; tries < 20 && focused !== 'diff-review-row'; tries++) {
      await sleep(250);
      focused = await evaluate('document.activeElement?.className');
    }
    assert.equal(focused, 'diff-review-row', 'F7 did not reach VS Code in a diff of another scheme');
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repo.dispose();
  }
}

/** Entry point called by @vscode/test-electron inside the extension host. */
export async function run(): Promise<void> {
  await viewIsShownInSourceControlByDefault();
  await viewMovesWithTheLocationSetting();
  await clickingAFileOpensAPreviewDiff();
  await f7StepsOnlyInExtensionDiffs();
}
