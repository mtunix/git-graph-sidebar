import * as assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { REVISION_SCHEME, toDiffRequest } from '../../src/core/revision';
import type { GraphViewProvider } from '../../src/extension/graphViewProvider';
import { openDiff } from '../../src/extension/openDiff';
import type { GitExtension } from '../../src/extension/vendor/git';
import { FixtureRepo, TEN_LINES } from '../fixture';
import { bringWindowToFront, clickAt, evaluate, evaluateInView, pressEnter, pressFunctionKey, pressKey, pressNamedKey } from './devtools';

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
  for (const action of ['Ref Filter', 'Fetch', 'Refresh']) {
    assert.ok(await waitFor(() => paneHasAction('Git Graph', action)), `${action} action not shown in Source Control`);
  }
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
    for (const action of ['Ref Filter', 'Fetch', 'Refresh']) {
      assert.ok(await waitFor(() => partHasAction('sidebar', action)), `${action} action not shown in its Activity Bar container`);
    }
  } finally {
    await settings.update('location', undefined, vscode.ConfigurationTarget.Global);
  }
  assert.ok(await waitFor(() => !extension.exports.visible), 'view still shown in its Activity Bar container');
  assert.ok(await waitFor(async () => !(await partHasAction('activitybar', 'Git Graph'))), 'unused Activity Bar container still shown');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  assert.ok(await waitFor(() => extension.exports.visible), 'view not back in Source Control');
}

// The view's own header among the Source Control views; built-in Git's views have their own Fetch and Refresh.
async function paneHasAction(title: string, label: string): Promise<boolean> {
  const labels = await evaluate(
    `[...document.querySelectorAll('.part.sidebar .pane-header')].filter((h) => h.querySelector('.title')?.textContent === ${JSON.stringify(title)}).flatMap((h) => [...h.querySelectorAll('.action-label')].map((e) => e.getAttribute('aria-label')))`,
  );
  return Array.isArray(labels) && labels.includes(label);
}

async function partHasAction(part: 'activitybar' | 'sidebar', label: string): Promise<boolean> {
  const labels = await evaluate(`[...document.querySelectorAll('.part.${part} .action-label')].map((e) => e.getAttribute('aria-label'))`);
  return Array.isArray(labels) && labels.includes(label);
}

async function openInGit(repo: FixtureRepo): Promise<void> {
  const git = vscode.extensions.getExtension<GitExtension>('vscode.git');
  assert.ok(git);
  await git.exports.getAPI(1).openRepository(vscode.Uri.file(repo.path));
}

// Posts the message the webview's click handler posts.
async function clickingAFileOpensAPreviewDiff(repo: FixtureRepo): Promise<void> {
  const path = 'dir #1/a b?.txt';
  try {
    await repo.commit('add', { files: { [path]: 'old\n' } });
    const hash = await repo.commit('edit', { files: { [path]: 'new\n' } });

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
  }
}

/** The names of the file rows listed flat under `row`, joined; rows of earlier tests stay expanded. */
function filesUnder(row: string): string {
  return `(() => { const names = []; for (let file = ${row}.nextElementSibling; file?.classList.contains('file'); file = file.nextElementSibling) names.push(file.querySelector('.name').textContent); return names.join(); })()`;
}

function subjectListed(subject: string): string {
  return `[...view.querySelectorAll('.subject')].some((s) => s.textContent === ${JSON.stringify(subject)})`;
}

async function viewShowsNoRepositoryUntilOneOpens(repo: FixtureRepo): Promise<void> {
  await repo.commit('first');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  await viewReaches("view.querySelector('.empty-state')?.textContent === 'No Git repository is open.'", 'no-repository state not shown');

  await openInGit(repo);

  await viewReaches(subjectListed('first'), 'commits not listed once the repository opened');
}

// The picker lists Auto, a separator, then repositories in opening order; quick input navigation skips the separator.
async function thePickerSwitchesTheRepository(): Promise<void> {
  const other = await FixtureRepo.create();
  try {
    await other.commit('in the other repository');
    await openInGit(other);
    assert.ok(await waitFor(() => paneHasAction('Git Graph', 'Repository')), 'Repository action not shown with two repositories');

    await pickRepositoryAt(2);

    await viewReaches(subjectListed('in the other repository'), 'picked repository not shown');
  } finally {
    await pickRepositoryAt(-2);
    await other.dispose();
  }
}

/** Accepts the picker item `steps` below (negative: above) the active one, which is the picked repository or Auto. */
async function pickRepositoryAt(steps: number): Promise<void> {
  void vscode.commands.executeCommand('gitGraphSidebar.selectRepository');
  assert.ok(await waitFor(async () => (await evaluate("document.querySelector('.quick-input-widget')?.style.display")) === ''), 'picker not shown');
  for (let i = 0; i < Math.abs(steps); i++) {
    await vscode.commands.executeCommand(steps > 0 ? 'workbench.action.quickOpenSelectNext' : 'workbench.action.quickOpenSelectPrevious');
  }
  await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
}

async function viewReaches(condition: string, message: string): Promise<void> {
  let failure = '';
  for (let tries = 0; tries < 40; tries++) {
    try {
      if ((await evaluateInView(condition)) === true) {
        return;
      }
    } catch (error) {
      // A view being shown has no DevTools target yet.
      failure = ` (${error instanceof Error ? error.message : JSON.stringify(error)})`;
    }
    await sleep(250);
  }
  assert.fail(`${message}: ${condition}${failure}`);
}

const TREE = "view.querySelector('[role=tree]')";
const FOCUSED_ROW = `${TREE}.querySelector('.row.focused')`;

/** Gives the tree DOM focus; the webview takes a while to accept it after being shown. */
async function focusTree(): Promise<void> {
  await viewReaches(`(${TREE}.focus(), view.hasFocus() && view.activeElement === ${TREE})`, 'tree not focused');
}

// Real F7 on the commit row ↓ focuses, then on a clicked file row; the view marks each file the review moves to.
async function f7InTheSidebarStartsTheReview(repo: FixtureRepo): Promise<void> {
  try {
    await repo.commit('add', { files: { 'a.txt': TEN_LINES, 'b.txt': TEN_LINES } });
    const hash = await repo.commit('review me', { files: { 'a.txt': TEN_LINES.replace('l3', 'L3'), 'b.txt': TEN_LINES.replace('l6', 'L6') } });
    const revisionOf = (path: string) => (uri: vscode.Uri) => uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(hash);
    // Shown again, the view starts a session that loads the new commits.
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'review me')?.parentElement";
    await viewReaches(`${row} !== undefined`, 'commit not listed');

    await focusTree();
    await viewReaches(`${FOCUSED_ROW} === ${row}`, 'commit row not focused');
    await pressFunctionKey(7);

    await viewReaches(`${filesUnder(row)} === 'a.txt,b.txt'`, 'commit not expanded');
    await cursorReaches(await visibleEditor(revisionOf('/a.txt')), 2);
    const current = "view.querySelector('.row.current .name')?.textContent";
    await viewReaches(`${current} === 'a.txt'`, 'first file not marked');
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(revisionOf('/b.txt')), 5);
    await viewReaches(`${current} === 'b.txt'`, 'next file not marked');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await viewReaches(`${current} === undefined`, 'file still marked after its diff closed');

    const fileRow = "[...view.querySelectorAll('.row.file')].find((file) => file.querySelector('.name')?.textContent === 'b.txt')";
    // A mouse click focuses the tree before the row's click handler runs.
    await focusTree();
    await evaluateInView(`${fileRow}.click()`);
    await visibleEditor(revisionOf('/b.txt'));
    await sleep(500);
    assert.equal(
      await evaluateInView(`view.hasFocus() && view.activeElement === ${TREE} && ${FOCUSED_ROW} === ${fileRow}`),
      true,
      'clicked file row lost focus to its diff',
    );
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await focusTree();
    await pressFunctionKey(7);

    await cursorReaches(await visibleEditor(revisionOf('/b.txt')), 5);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// Real F7 on the expanded Outgoing row; the review steps across the range's files, diffed against the merge base.
async function f7OnTheOutgoingRowReviewsItsRange(repo: FixtureRepo): Promise<void> {
  try {
    await repo.commit('pushed', { files: { 'o1.txt': TEN_LINES, 'o2.txt': TEN_LINES } });
    // `origin` is the web remote of the row menu test.
    await repo.addRemote('pushed');
    await repo.push('pushed', 'main', { setUpstream: true });
    await repo.commit('outgoing 1', { files: { 'o1.txt': TEN_LINES.replace('l4', 'L4') } });
    const tip = await repo.commit('outgoing 2', { files: { 'o2.txt': TEN_LINES.replace('l7', 'L7') } });
    const revisionOf = (path: string) => (uri: vscode.Uri) =>
      uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(tip) && uri.query.includes('range=outgoing');
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const row = "view.querySelector('.row.changes')";
    await viewReaches(`${row}?.querySelector('.description')?.textContent === 'main'`, 'outgoing row not listed');
    await evaluateInView("(rows => { rows.scrollTop = 0; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await focusTree();
    await evaluateInView(`${row}.click()`);
    await viewReaches(`${row}.getAttribute('aria-expanded') === 'true' && ${filesUnder(row)} === 'o1.txt,o2.txt'`, 'outgoing row not expanded');
    await viewReaches(`${FOCUSED_ROW} === ${row}`, 'outgoing row not focused');

    await pressFunctionKey(7);

    await cursorReaches(await visibleEditor(revisionOf('/o1.txt')), 3);
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.label, 'o1.txt (Outgoing Changes)');
    const current = "view.querySelector('.row.current .name')?.textContent";
    await viewReaches(`${current} === 'o1.txt'`, 'first file not marked');
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(revisionOf('/o2.txt')), 6);
    await viewReaches(`${current} === 'o2.txt'`, 'next file not marked');

    // A clicked diff has no review yet; F7 in it reads the range from its URI.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await graphExtension().exports.handleMessage({ type: 'openDiff', direction: 'outgoing', path: 'o1.txt', preview: true });
    const clicked = await visibleEditor(revisionOf('/o1.txt'));
    // The view opens diffs keeping its own focus.
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    clicked.selection = new vscode.Selection(0, 0, 0, 0);
    await pressFunctionKey(7);
    await cursorReaches(clicked, 3);
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(revisionOf('/o2.txt')), 6);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// Real Tab and ↓ choose the second parent on the expanded merge row; a clicked diff and F7 in it follow that parent.
async function aMergeRowComparesWithTheChosenParent(repo: FixtureRepo): Promise<void> {
  try {
    await repo.commit('merge base', { files: { 'q1.txt': TEN_LINES, 'q2.txt': TEN_LINES } });
    await repo.branch('side');
    await repo.checkout('side');
    const side = await repo.commit('side work', { files: { 's.txt': 's\n' } });
    await repo.checkout('main');
    await repo.commit('main work', { files: { 'q1.txt': TEN_LINES.replace('l3', 'L3'), 'q2.txt': TEN_LINES.replace('l6', 'L6') } });
    const merge = await repo.merge('merge side', 'side');
    const revisionOf = (path: string) => (uri: vscode.Uri) =>
      uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(merge) && uri.query.includes(`base=${side}`);
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'merge side')?.parentElement";
    const picker = `${row}.querySelector('.parent-picker')`;
    const files = filesUnder(row);
    await viewReaches(`${row} !== undefined`, 'merge not listed');
    await focusTree();
    await evaluateInView(`${row}.click()`);
    await viewReaches(`${picker}?.getAttribute('aria-label') === 'Compare with Parent' && ${files} === 's.txt'`, 'merge not expanded against its first parent');

    await pressKey('Tab', 'Tab', 9);
    await viewReaches(`view.activeElement === ${picker}`, 'Tab did not reach the parent picker');
    await pressNamedKey('ArrowDown');

    await viewReaches(`${picker}.selectedOptions[0].textContent === 'Parent 2 (${side.slice(0, 7)})' && ${files} === 'q1.txt,q2.txt'`, 'files not against the second parent');
    await evaluateInView(`${row}.nextElementSibling.click()`);
    const clicked = await visibleEditor(revisionOf('/q1.txt'));
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.label, `q1.txt (${side.slice(0, 7)}..${merge.slice(0, 7)})`);
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    clicked.selection = new vscode.Selection(0, 0, 0, 0);
    await pressFunctionKey(7);
    await cursorReaches(clicked, 2);
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(revisionOf('/q2.txt')), 5);
    await graphExtension().exports.revealCommit(repo.path, merge, 'q1.txt');
    await viewReaches(`${picker}.selectedIndex === 1 && view.querySelector('.row.current .name')?.textContent === 'q1.txt'`, 'revealed file not marked against the chosen parent');

    await evaluateInView(`${row}.click()`);
    await evaluateInView(`${row}.click()`);
    await viewReaches(`${picker}?.selectedIndex === 0 && ${files} === 's.txt'`, 'collapsing kept the chosen parent');
    await evaluateInView(`${row}.click()`);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// Real row menus compare two commits, then HEAD with the working tree; real F7 on the pinned row steps through its diffs,
// whose right side is the editable working-tree file.
async function theRowMenusCompareCommitsAndTheWorkingTree(repo: FixtureRepo): Promise<void> {
  try {
    const base = await repo.commit('compare base');
    const head = await repo.commit('compare me', { files: { 'w1.txt': TEN_LINES, 'w2.txt': TEN_LINES } });
    await writeFile(join(repo.path, 'w1.txt'), TEN_LINES.replace('l3', 'L3'));
    await writeFile(join(repo.path, 'w2.txt'), TEN_LINES.replace('l6', 'L6'));
    await writeFile(join(repo.path, 'w3.txt'), 'untracked\n');
    const short = (hash: string): string => hash.slice(0, 7);
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const rowOf = (subject: string): string =>
      `[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === ${JSON.stringify(subject)})?.parentElement`;
    const headRow = rowOf('compare me');
    const comparison = "view.querySelector('.row.comparison')";
    await viewReaches(`${headRow} !== undefined`, 'commit not listed');

    await openRowMenu(headRow);
    await clickMenuItem('Select for Compare');
    await viewReaches(`${headRow}.getAttribute('aria-label').endsWith(', selected for compare')`, 'row not marked for compare');
    assert.ok((await openRowMenu(rowOf('compare base'))).includes('Compare with Selected'), 'Compare with Selected not offered on another row');
    await clickMenuItem('Compare with Selected');
    await viewReaches(`${comparison}?.textContent === '${short(base)} ↔ ${short(head)}'`, 'ancestor not compared left');
    await viewReaches(`!${headRow}.getAttribute('aria-label').includes('selected for compare')`, 'mark kept once compared');
    const boxes = `[${comparison}, ...${comparison}.querySelectorAll('.compare-icon, .subject, .row-action')].map((e) => e.getBoundingClientRect())`;
    assert.equal(
      await evaluateInView(`(([row, icon, title, close]) => row.height === 22 && icon.right <= title.left && title.right <= close.left)(${boxes})`),
      true,
      'comparison row not one 22px line of icon, title and close button',
    );
    assert.equal(await evaluateInView(`${comparison}.querySelector('.row-action').tabIndex`), -1, 'close button is a Tab stop');
    const tree = "view.querySelector('.comparison-pane [role=tree]')";
    await viewReaches(`(${tree}.focus(), view.hasFocus() && ${tree}.querySelector('.row.focused') === ${comparison})`, 'comparison row not focused');
    await pressKey('Delete', 'Delete', 46);
    await viewReaches(`${comparison} === null`, 'Delete on the comparison row did not close it');

    await openRowMenu(headRow);
    await clickMenuItem('Compare with Working Tree');
    await viewReaches(`${comparison}?.textContent === '${short(head)} ↔ Working Tree'`, 'working-tree comparison not shown');
    await evaluateInView(`${comparison}.click()`);
    await viewReaches(`${filesUnder(comparison)} === 'w1.txt,w2.txt,w3.txt'`, 'comparison not expanded to its files, untracked included');
    await viewReaches(`(${tree}.focus(), view.activeElement === ${tree} && ${tree}.querySelector('.row.focused') === ${comparison})`, 'comparison row not focused');
    await pressFunctionKey(7);

    const onDisk = (name: string) => (uri: vscode.Uri) => uri.scheme === 'file' && uri.fsPath === join(repo.path, name);
    const w1 = await visibleEditor(onDisk('w1.txt'));
    await cursorReaches(w1, 2);
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.label, `w1.txt (${short(head)} ↔ Working Tree)`);
    await viewReaches("view.querySelector('.comparison-pane .row.current .name')?.textContent === 'w1.txt'", 'reviewed file not marked');
    const edited = await w1.edit((edit) => {
      edit.replace(new vscode.Range(7, 0, 7, 2), 'L8');
    });
    assert.ok(edited, 'working-tree side not editable');
    assert.equal(w1.document.isDirty, true);
    assert.ok(await w1.document.save(), 'working-tree side not saved');
    await pressFunctionKey(7);
    await cursorReaches(w1, 7);
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(onDisk('w2.txt')), 5);
    await pressFunctionKey(7); // End-of-file hint.
    await pressFunctionKey(7);
    await cursorReaches(await visibleEditor(onDisk('w3.txt')), 0);
    await pressFunctionKey(7);
    const status = "[...document.querySelectorAll('.statusbar-item')].some((item) => item.textContent === 'End of comparison')";
    assert.ok(await waitFor(async () => (await evaluate(status)) === true), 'no End of comparison hint after the last file');

    const close = `${comparison}.querySelector('.row-action')`;
    await viewReaches(`(${close}.focus(), view.hasFocus() && view.activeElement === ${close})`, 'close button not focused');
    await pressEnter();
    await viewReaches(`${comparison} === null`, 'Enter on the close button did not close the comparison');
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repo.git('checkout', '--', 'w1.txt', 'w2.txt');
    await rm(join(repo.path, 'w3.txt'), { force: true });
  }
}

// Types into the search box and presses Enter and Escape the way the input's own events reach the view.
async function showInGraphThenEnterMovesBetweenMatches(repo: FixtureRepo): Promise<void> {
  const input = "view.querySelector('.search-field input')";
  const typeSearch = (text: string): Promise<unknown> =>
    evaluateInView(`(i => { i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })(${input})`);
  const filterToggle = `view.querySelector('.search-toggle[title="Filter"]')`;
  try {
    await repo.commit('needle old');
    await repo.commit('between');
    await repo.commit('needle new');
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await viewReaches(subjectListed('needle new'), 'commit not listed');
    await evaluateInView("(rows => { rows.scrollTop = 200; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await typeSearch('needle');
    const result = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'needle old')?.parentElement";
    await viewReaches(`view.querySelectorAll('.row-action').length === 2 && ${result} !== undefined`, 'results not listed');
    await viewReaches(`view.querySelectorAll('.row-action').length === 2 && ${result}.querySelector('svg.graph') !== null`, 'results not drawn as a graph');
    assert.equal(await evaluateInView("[...view.querySelectorAll('.row-action')].every((button) => button.tabIndex === -1)"), true, 'Show in Graph is a Tab stop');

    await evaluateInView(`${result}.querySelector('.row-action').click()`);

    const currentMatch = "view.querySelector('.row.current-match .subject')?.textContent";
    await viewReaches(`${filterToggle}.getAttribute('aria-pressed') === 'false' && ${currentMatch} === 'needle old'`, 'result not shown in graph');
    await viewReaches(`view.activeElement === ${TREE} && ${FOCUSED_ROW}?.querySelector('.subject').textContent === 'needle old'`, 'shown row not focused in the graph');
    await viewReaches(`view.querySelectorAll('.row.match').length === 2 && ${subjectListed('between')}`, 'graph not highlighting matches');
    await evaluateInView(`${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await viewReaches(`${currentMatch} === 'needle new'`, 'Enter did not wrap to the first match');
    assert.match(String(await evaluateInView("view.querySelector('[aria-live]')?.textContent")), /^needle new, /, 'current match not announced');
    // A search typed in Highlight mode asks for no graph; Filter asks again.
    await typeSearch('needle old');
    await viewReaches("view.querySelectorAll('.row.match').length === 1", 'Highlight search not run');
    await evaluateInView(`${filterToggle}.click()`);
    await viewReaches(`${result}?.querySelector('svg.graph') != null`, 'results not drawn as a graph after switching back to Filter');
    await evaluateInView(`${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await viewReaches("view.querySelector('.rows').scrollTop === 200", 'Escape did not restore the scroll from before the search');

    await typeSearch('needle old');
    await viewReaches(`${result}?.querySelector('svg.graph') != null`, 'result not listed');
    await focusTree();
    await viewReaches(`${FOCUSED_ROW} === ${result}`, 'result row not focused');
    await pressKey('Enter', 'Enter', 13, { ctrl: true });
    await viewReaches(`${currentMatch} === 'needle old' && view.activeElement === ${TREE} && ${FOCUSED_ROW}?.querySelector('.subject').textContent === 'needle old'`, 'Ctrl+Enter did not show the result in the graph');
  } finally {
    await evaluateInView(`${filterToggle}.getAttribute('aria-pressed') === 'false' && ${filterToggle}.click()`);
    await typeSearch('');
  }
}

// The regex worker is a bundle of its own, loaded from dist/.
async function aRegexSearchMatchesInItsWorker(repo: FixtureRepo): Promise<void> {
  const box = "view.querySelector('.search-field input')";
  const regexToggle = `view.querySelector('.search-toggle[title="Use Regular Expression"]')`;
  const typeSearch = (text: string): Promise<unknown> =>
    evaluateInView(`(${box}.value = ${JSON.stringify(text)}, ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
  try {
    await repo.commit('regex 42');
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await viewReaches(subjectListed('regex 42'), 'commit not listed');
    await evaluateInView(`${regexToggle}.click()`);

    await typeSearch('^regex \\d+$');

    await viewReaches(`view.querySelector('.search-status')?.textContent.startsWith('1 result') && ${subjectListed('regex 42')}`, 'regex search not run');
  } finally {
    await evaluateInView(`${regexToggle}.getAttribute('aria-pressed') === 'true' && ${regexToggle}.click()`);
    await typeSearch('');
  }
}

async function theClearButtonEmptiesTheSearch(repo: FixtureRepo): Promise<void> {
  const box = "view.querySelector('.search-field input')";
  const clear = `view.querySelector('.search-toggle[title="Clear Search"]')`;
  const regexToggle = `view.querySelector('.search-toggle[title="Use Regular Expression"]')`;
  const typeSearch = (text: string): Promise<unknown> =>
    evaluateInView(`(${box}.value = ${JSON.stringify(text)}, ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
  try {
    await repo.commit('clear me');
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await viewReaches(subjectListed('clear me'), 'commit not listed');
    assert.equal(await evaluateInView(`${clear} === null`), true, 'clear button shown on an empty search');
    assert.equal(await evaluateInView("view.querySelector('.search [aria-live]')?.textContent"), '', 'no results live region before the first search');
    await evaluateInView(`${regexToggle}.click()`);
    await typeSearch('clear');
    await viewReaches(`${clear} !== null`, 'no clear button on a search with text');

    await evaluateInView(`(${clear}.focus(), ${clear}.click())`);

    await viewReaches(
      `${box}.value === '' && ${clear} === null && view.activeElement === ${box} && view.querySelector('.search-status') === null`,
      'clear button did not empty the search and focus the box',
    );
    assert.equal(await evaluateInView(`${regexToggle}.getAttribute('aria-pressed')`), 'true', 'clearing turned the regex toggle off');
  } finally {
    await evaluateInView(`${regexToggle}.getAttribute('aria-pressed') === 'true' && ${regexToggle}.click()`);
    await typeSearch('');
  }
}

// Global state outlives the run, so the test sets each layout through its command.
async function theTitleToggleNestsFilesUnderFolders(repo: FixtureRepo): Promise<void> {
  const scm = vscode.workspace.getConfiguration('scm');
  try {
    const hash = await repo.commit('nest me', { files: { 'a.txt': 'a\n', 'src/core/x.txt': 'x\n' } });
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await vscode.commands.executeCommand('gitGraphSidebar.viewAsList');
    assert.ok(await waitFor(() => paneHasAction('Git Graph', 'View as Tree')), 'View as Tree action not shown in list layout');
    const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'nest me')?.parentElement";
    await viewReaches(`${row} !== undefined`, 'commit not listed');
    await evaluateInView(`${row}.click()`);
    await viewReaches(`${filesUnder(row)} === 'a.txt,x.txt' && view.querySelector('.row.folder') === null`, 'files not listed flat');

    await vscode.commands.executeCommand('gitGraphSidebar.viewAsTree');

    assert.ok(await waitFor(() => paneHasAction('Git Graph', 'View as List')), 'View as List action not shown in tree layout');
    await viewReaches("view.querySelector('.row.folder') !== null", 'folder not shown');
    const nested = "[...view.querySelectorAll('.row.file')].find((file) => file.querySelector('.name')?.textContent === 'x.txt')";
    await evaluateInView(`${nested}.click()`);
    await visibleEditor((uri) => uri.scheme === REVISION_SCHEME && uri.path === '/src/core/x.txt' && uri.query.includes(hash));
    await viewReaches("view.querySelector('.row.current .name')?.textContent === 'x.txt'", 'nested file not marked');

    const folders = "[...view.querySelectorAll('.row.folder .name')].map((name) => name.textContent).join()";
    await viewReaches(`${folders} === 'src/core'`, 'single-child folders not compacted');
    await scm.update('compactFolders', false, vscode.ConfigurationTarget.Global);
    await viewReaches(`${folders} === 'src,core'`, 'folders still compacted with scm.compactFolders off');
  } finally {
    await scm.update('compactFolders', undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('gitGraphSidebar.viewAsList');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// Items of the open context menu; the workbench renders it, possibly inside a shadow root.
const MENU_ITEMS = `[document, ...[...document.querySelectorAll('*')].flatMap((e) => (e.shadowRoot ? [e.shadowRoot] : []))]
  .flatMap((root) => [...root.querySelectorAll('.monaco-menu .action-menu-item')])`;

const ROW_MENU_LABELS: readonly unknown[] = [
  'Open Commit on Remote',
  'Copy Commit Hash',
  'Copy Commit Message',
  'Select for Compare',
  'Compare with Selected',
  'Compare with Working Tree',
  'Open File at Revision',
  'Open Current File',
  'Reveal in Explorer',
  'Copy Relative Path',
];

/** Right-clicks `row` the way the view's own `contextmenu` event reaches VS Code; returns the menu's row item labels. */
async function openRowMenu(row: string): Promise<unknown[]> {
  await evaluateInView(`(row => {
    const { left, top } = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left + 20, clientY: top + 10 }));
  })(${row})`);
  return rowMenuItems();
}

/** The open context menu's row item labels; other extensions and the workbench (chat) add items to every webview's menu. */
async function rowMenuItems(): Promise<unknown[]> {
  const labels = `${MENU_ITEMS}.map((item) => item.querySelector('.action-label')?.textContent)`;
  let shown: unknown[] = [];
  await waitFor(async () => {
    const value = await evaluate(labels);
    shown = Array.isArray(value) ? value : [];
    return shown.length > 0;
  });
  return shown.filter((label) => ROW_MENU_LABELS.includes(label));
}

async function clickMenuItem(label: string): Promise<void> {
  // A menu ignores clicks right after it opens, and slides into place meanwhile.
  await sleep(500);
  const center = await evaluate(`(item => item && (({ left, top, width, height }) => [left + width / 2, top + height / 2])(item.getBoundingClientRect()))(
    ${MENU_ITEMS}.find((item) => item.querySelector('.action-label')?.textContent === ${JSON.stringify(label)}))`);
  assert.ok(Array.isArray(center) && typeof center[0] === 'number' && typeof center[1] === 'number', `no menu item ${label}`);
  await clickAt(center[0], center[1]);
}

// Real context menus from the manifest's `webview/context` items, opened on rows and acting on them.
async function rowMenusActOnTheirRow(repo: FixtureRepo): Promise<void> {
  try {
    await repo.commit('menu me', { files: { 'menu.txt': 'm\n' } });
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'menu me')?.parentElement";
    await viewReaches(`${row} !== undefined`, 'commit not listed');

    assert.deepEqual(await openRowMenu(row), ['Copy Commit Hash', 'Copy Commit Message', 'Select for Compare', 'Compare with Working Tree']);
    // Never clicked: it would open a browser.
    await repo.git('remote', 'add', 'origin', 'https://github.com/owner/repo.git');
    await vscode.commands.executeCommand('gitGraphSidebar.refresh');
    await viewReaches(`${row}?.dataset.vscodeContext.includes('openOnRemote')`, 'commit link not offered');
    assert.deepEqual(await openRowMenu(row), ['Open Commit on Remote', 'Copy Commit Hash', 'Copy Commit Message', 'Select for Compare', 'Compare with Working Tree']);

    await evaluateInView(`${row}.click()`);
    const fileRow = "[...view.querySelectorAll('.row.file')].find((file) => file.querySelector('.name')?.textContent === 'menu.txt')";
    await viewReaches(`${fileRow} !== undefined`, 'commit not expanded');
    assert.deepEqual(await openRowMenu(fileRow), ['Open File at Revision', 'Open Current File', 'Reveal in Explorer', 'Copy Relative Path']);
    await clickMenuItem('Open Current File');

    await visibleEditor((uri) => uri.scheme === 'file' && uri.fsPath === join(repo.path, 'menu.txt'));
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

/** Dispatches a pointer event of `type` on the view's `element`, bubbling as the browser's own does. */
function mouseIn(element: string, type: string): Promise<unknown> {
  return evaluateInView(`${element}.dispatchEvent(new MouseEvent('${type}', { bubbles: ${String(type !== 'mouseenter' && type !== 'mouseleave')} }))`);
}

// A pointer resting on a commit row opens its card; pressing the row before the delay opens none.
async function aPressOnARowOpensNoHoverCard(repo: FixtureRepo): Promise<void> {
  await repo.commit('hover me');
  await vscode.commands.executeCommand('workbench.view.explorer');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'hover me')?.parentElement";
  await viewReaches(`${row} !== undefined`, 'commit not listed');
  const mouse = (type: string): Promise<unknown> => mouseIn(row, type);

  await mouse('mouseenter');
  await viewReaches("view.querySelector('.hover') !== null", 'resting pointer opened no hover card');
  await mouse('mouseleave');
  await viewReaches("view.querySelector('.hover') === null", 'hover card stayed after the pointer left');

  await mouse('mouseenter');
  await mouse('mousedown');
  await mouse('click');
  await sleep(1000);
  assert.equal(await evaluateInView("view.querySelector('.hover') === null"), true, 'pressed row opened a hover card');
  await mouse('click'); // Collapses the row again.
  await mouse('mouseleave');

  // Escape on the search box: a shown card takes the first.
  const box = "view.querySelector('.search-field input')";
  const escape = (): Promise<unknown> => evaluateInView(`${box}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  try {
    await evaluateInView(`(${box}.value = 'hover me', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
    await viewReaches(`${row}?.querySelector('.row-action') != null`, 'commit not filtered');
    await mouse('mouseenter');
    await viewReaches("view.querySelector('.hover') !== null", 'resting pointer opened no hover card');
    await escape();
    await viewReaches(`view.querySelector('.hover') === null && ${box}.value === 'hover me'`, 'first Escape did not only close the hover card');
    await escape();
    await viewReaches(`${box}.value === ''`, 'second Escape did not clear the search');
  } finally {
    await mouse('mouseleave');
    await evaluateInView(`(${box}.value = '', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
  }
}

// Real key presses; the tree keeps DOM focus while its focused row leaves the rendered window.
async function keysWalkTheTree(repo: FixtureRepo): Promise<void> {
  try {
    for (let i = 0; i < 80; i++) {
      await repo.commit(`filler ${String(i)}`);
    }
    const hash = await repo.commit('walk me', { files: { 'w.txt': 'w\n' } });
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    const row = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'walk me')?.parentElement";
    await viewReaches(`${row} !== undefined`, 'commit not listed');
    await focusTree();

    await viewReaches(`${FOCUSED_ROW} === ${row} && ${TREE}.getAttribute('aria-activedescendant') === ${row}.id`, 'tree focused no row');
    assert.match(String(await evaluateInView(`${row}.getAttribute('aria-label')`)), /^walk me, Ada Lovelace, .+, main$/);
    // Show Hover: the workbench resolves the chord the webview forwards.
    await pressKey('k', 'KeyK', 75, { ctrl: true });
    await pressKey('i', 'KeyI', 73, { ctrl: true });
    await viewReaches(
      `view.querySelector('.hover .full-hash')?.textContent === '${hash}' && view.activeElement === view.querySelector('.hover')`,
      'Ctrl+K Ctrl+I showed no focused hover card',
    );
    await pressNamedKey('Escape');
    await viewReaches(`view.querySelector('.hover') === null && view.activeElement === ${TREE}`, 'Escape did not return focus to the tree');
    await pressFunctionKey(10, { shift: true });
    assert.ok((await rowMenuItems()).includes('Copy Commit Hash'), 'Shift+F10 opened no menu of the focused row');
    await pressNamedKey('Escape');
    await focusTree();

    await pressNamedKey('ArrowRight');
    await viewReaches(`${row}.getAttribute('aria-expanded') === 'true' && ${filesUnder(row)} === 'w.txt'`, 'commit not expanded');
    await pressNamedKey('ArrowRight');
    await viewReaches(`${FOCUSED_ROW}?.getAttribute('aria-label') === 'w.txt, Added'`, 'file row not focused');
    await pressNamedKey('Enter');
    const tab = await waitFor(() => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return input instanceof vscode.TabInputTextDiff && input.modified.path === '/w.txt' && input.modified.query.includes(hash);
    });
    assert.ok(tab, 'Enter opened no diff of the file');
    // The diff takes the focus once its documents load, after its tab shows; taken back earlier, it steals the next key.
    assert.ok(await waitFor(async () => (await evaluate("document.activeElement?.closest('.monaco-diff-editor') != null")) === true), 'diff took no focus');
    await focusTree();
    await pressNamedKey('ArrowLeft');
    await viewReaches(`${FOCUSED_ROW} === ${row}`, 'commit row not focused again');
    await pressNamedKey('ArrowLeft');
    await viewReaches(`${row}.getAttribute('aria-expanded') === 'false' && ${filesUnder(row)} === ''`, 'commit not collapsed');

    // A window that draws no frames defers scroll events; a user's scroll always has one.
    await evaluateInView("(rows => { rows.scrollTop = 1e6; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await viewReaches(`${FOCUSED_ROW} === null && !${TREE}.hasAttribute('aria-activedescendant')`, 'focused row still rendered');
    assert.equal(await evaluateInView(`view.activeElement === ${TREE}`), true, 'tree lost focus with its focused row');
    const rowInView = `(({ top, bottom }, list) => top >= list.top && bottom <= list.bottom)(${row}.getBoundingClientRect(), view.querySelector('.rows').getBoundingClientRect())`;
    await pressKey('k', 'KeyK', 75, { ctrl: true });
    await pressKey('i', 'KeyI', 73, { ctrl: true });
    await viewReaches(`view.querySelector('.hover .full-hash')?.textContent === '${hash}' && ${rowInView}`, 'Ctrl+K Ctrl+I left the focused row out of view');
    await pressNamedKey('Escape');
    await viewReaches(`view.querySelector('.hover') === null && view.activeElement === ${TREE}`, 'Escape did not return focus to the tree');
    await evaluateInView("(rows => { rows.scrollTop = 1e6; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await viewReaches(`${FOCUSED_ROW} === null`, 'focused row still rendered');
    await pressFunctionKey(10, { shift: true });
    assert.ok((await rowMenuItems()).includes('Copy Commit Hash'), 'Shift+F10 opened no menu of the off-screen focused row');
    assert.equal(await evaluateInView(rowInView), true, 'Shift+F10 left the focused row out of view');
    await clickMenuItem('Copy Commit Hash');
    assert.ok(await waitFor(async () => (await vscode.env.clipboard.readText()) === hash), 'Shift+F10 opened the menu of another row');
    await focusTree();
    await evaluateInView("(rows => { rows.scrollTop = 0; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await viewReaches(`${FOCUSED_ROW} === ${row} && ${TREE}.getAttribute('aria-activedescendant') === ${row}.id`, 'focus not back on its row');
    await evaluateInView("(rows => { rows.scrollTop = 1e6; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
    await pressNamedKey('ArrowDown');
    await viewReaches(`${FOCUSED_ROW}?.querySelector('.subject')?.textContent === 'filler 79'`, 'next row not focused and revealed');
    // The view restores its saved scroll position; later tests expect the newest commits in view.
    await evaluateInView("(rows => { rows.scrollTop = 0; rows.dispatchEvent(new Event('scroll')); })(view.querySelector('.rows'))");
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// The card docks below the list, which shrinks around the row it describes; it stays while the pointer crosses other rows.
async function theHoverCardCoversNoRow(): Promise<void> {
  await vscode.commands.executeCommand('workbench.view.explorer');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  const rows = "view.querySelector('.rows')";
  const subjects = "[...view.querySelectorAll('.row.commit .subject')]";
  await viewReaches(`${subjects}.length > 0`, 'no commit listed');
  const lastShown = String(
    await evaluateInView(
      `${subjects}.filter((s) => s.parentElement.getBoundingClientRect().bottom <= ${rows}.getBoundingClientRect().bottom).at(-1)?.textContent`,
    ),
  );
  const row = (subject: string): string => `${subjects}.find((s) => s.textContent === ${JSON.stringify(subject)})?.parentElement`;
  const above = String(await evaluateInView(`${row(lastShown)}.previousElementSibling.querySelector('.subject').textContent`));
  const card = "view.querySelector('.hover')";
  const hash = `${card}?.querySelector('.full-hash')?.textContent`;

  await mouseIn(row(lastShown), 'mouseenter');
  await viewReaches(`${card} !== null`, 'resting pointer opened no hover card');
  const rect = (element: string): string => `${element}.getBoundingClientRect()`;
  assert.equal(await evaluateInView(`${rect(rows)}.bottom <= ${rect(card)}.top`), true, 'hover card covers the list');
  await viewReaches(
    `${rect(row(lastShown))}.top >= ${rect(rows)}.top && ${rect(row(lastShown))}.bottom <= ${rect(rows)}.bottom`,
    'hovered row left the shrunken list',
  );

  // Past the hide delay, before the show delay.
  const hashAfterHideDelay = async (): Promise<unknown> => {
    await evaluateInView(`(window => { window.smokeCardHash = undefined; setTimeout(() => { window.smokeCardHash = ${hash} ?? null; }, 350); })(view.defaultView)`);
    await viewReaches('view.defaultView.smokeCardHash !== undefined', 'card not sampled');
    return evaluateInView('view.defaultView.smokeCardHash');
  };
  const first = String(await evaluateInView(hash));
  await mouseIn(row(lastShown), 'mouseleave');
  await mouseIn(row(above), 'mouseenter');
  assert.equal(await hashAfterHideDelay(), first, 'hover card closed while the pointer crossed rows');
  await viewReaches(`${hash} !== null && ${hash} !== ${JSON.stringify(first)}`, 'hover card did not move to the row under the pointer');
  await mouseIn(row(above), 'mouseleave');
  await viewReaches(`${card} === null`, 'hover card stayed after the pointer left');
}

// Real keys in the search box; ↑ recalls the query from workspace state through the host.
async function searchFitsDailyUse(repo: FixtureRepo): Promise<void> {
  const box = "view.querySelector('.search-field input')";
  const row = (subject: string): string => `[...view.querySelectorAll('.subject')].find((s) => s.textContent === ${JSON.stringify(subject)})?.parentElement`;
  try {
    await repo.branch('elsewhere');
    await repo.commit('find me');
    await repo.checkout('elsewhere');
    // Outside the graph, which loads files only for its own commits.
    await repo.commit('find me elsewhere', { files: { 'found.txt': 'f\n' } });
    await repo.checkout('main');
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await viewReaches(`${row('find me')} !== undefined`, 'commit not listed');
    await focusTree();

    await pressKey('f', 'KeyF', 70, { ctrl: true });
    await viewReaches(`view.activeElement === ${box}`, 'Ctrl+F did not focus the search box');

    await evaluateInView(`(${box}.value = 'find me', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
    const hint = "view.querySelector('.search-scope')";
    const narrow = `${hint}?.textContent === 'Search all branches' && ${row('find me elsewhere')} === undefined`;
    await viewReaches(narrow, 'no hint to search all branches');
    await graphExtension().exports.handleMessage({ type: 'setRefFilter', filter: 'all' });
    await viewReaches(`${row('find me elsewhere')} !== undefined && ${hint} === null`, 'search did not follow the ref filter to All');
    await graphExtension().exports.handleMessage({ type: 'setRefFilter', filter: 'auto' });
    await viewReaches(narrow, 'search did not follow the ref filter back to Auto');
    await evaluateInView(`(${hint}.focus(), ${hint}.click())`);
    await viewReaches(`${row('find me elsewhere')} !== undefined && ${hint} === null`, 'other branch not searched');
    assert.equal(await evaluateInView(`view.activeElement === ${box}`), true, 'focus not back in the search box');

    assert.ok((await openRowMenu(row('find me elsewhere'))).includes('Copy Commit Message'), 'no commit menu on a search result');
    await pressKey('Escape', 'Escape', 27);
    await evaluateInView(`${row('find me elsewhere')}.click()`);
    const fileRow = "[...view.querySelectorAll('.row.file')].find((file) => file.querySelector('.name')?.textContent === 'found.txt')";
    await viewReaches(`${fileRow} !== undefined`, 'search result not expanded');
    await evaluateInView(`(${TREE}.focus(), ${fileRow}.click())`);
    await visibleEditor((uri) => uri.scheme === REVISION_SCHEME && uri.path === '/found.txt');

    await viewReaches(`view.hasFocus() && view.activeElement === ${TREE} && ${FOCUSED_ROW} === ${fileRow}`, 'result file row not focused');
    await pressKey('Escape', 'Escape', 27);
    await viewReaches(`${box}.value === '' && view.querySelector('.row .graph') !== null`, 'Esc on a result did not bring the graph back');
    await evaluateInView(`${box}.focus()`);
    await pressKey('ArrowUp', 'ArrowUp', 38);
    await viewReaches(`${box}.value === 'find me'`, 'ArrowUp did not recall the query');
  } finally {
    await evaluateInView(`(${box}.value = '', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// The Explorer's arguments: the clicked resource, then the selection. The launch opens no folder, so no Explorer item to click.
async function openFileHistoryFiltersToTheFile(repo: FixtureRepo): Promise<void> {
  const box = "view.querySelector('.search-field input')";
  const filterToggle = `view.querySelector('.search-toggle[title="Filter"]')`;
  const subjects = "[...view.querySelectorAll('.subject')].map((s) => s.textContent).join()";
  const openFileHistory = (uri: vscode.Uri): Thenable<unknown> => vscode.commands.executeCommand('gitGraphSidebar.openFileHistory', uri, [uri]);
  const other = await FixtureRepo.create();
  try {
    await repo.commit('history old', { files: { 'hist ory.txt': 'a\n' } });
    await repo.commit('not history');
    await repo.commit('history new', { files: { 'hist ory.txt': 'b\n' } });
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
    await viewReaches(subjectListed('history new'), 'commit not listed');
    await evaluateInView(`${filterToggle}.getAttribute('aria-pressed') === 'true' && ${filterToggle}.click()`);

    await openFileHistory(vscode.Uri.file(join(repo.path, 'hist ory.txt')));

    await viewReaches(
      `${box}.value === 'path:"hist ory.txt"' && ${filterToggle}.getAttribute('aria-pressed') === 'true' && ${subjects} === 'history new,history old'`,
      "file's commits not filtered",
    );
    await other.commit('in other', { files: { 'o.txt': 'o\n' } });
    await other.commit('not o');
    await openInGit(other);
    await openFileHistory(vscode.Uri.file(join(other.path, 'o.txt')));
    await viewReaches(`${box}.value === 'path:o.txt' && ${subjects} === 'in other'`, "other repository's file not filtered");
  } finally {
    await evaluateInView(`(${box}.value = '', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
    await other.dispose();
  }
}

// The real editor context menu; an unsaved line above the cursor shifts it.
async function revealLineShowsItsCommit(repo: FixtureRepo): Promise<void> {
  const commitRow = "[...view.querySelectorAll('.subject')].find((subject) => subject.textContent === 'blamed')?.parentElement";
  try {
    await repo.commit('before blamed', { files: { 'reveal.txt': TEN_LINES } });
    await repo.commit('blamed', { files: { 'reveal.txt': TEN_LINES.replace('l3', 'L3') } });
    await repo.commit('after blamed', { files: { 'other.txt': 'o\n' } });
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(join(repo.path, 'reveal.txt')));
    await editor.edit((edit) => {
      edit.insert(new vscode.Position(0, 0), 'unsaved\n');
    });
    editor.selection = new vscode.Selection(3, 0, 3, 0);

    await vscode.commands.executeCommand('editor.action.showContextMenu');
    await clickMenuItem('Reveal Line in Git Graph');

    await viewReaches(
      `${commitRow}?.getAttribute('aria-expanded') === 'true' && view.querySelector('.row.current .name')?.textContent === 'reveal.txt'`,
      "line's commit not expanded with its file marked",
    );
  } finally {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
}

// The command as the menu runs it; the ref filter, set as the picker sets it, draws a branch without the line's commit.
async function revealLineOfAnUndrawnCommitSearchesAllBranches(repo: FixtureRepo): Promise<void> {
  const box = "view.querySelector('.search-field input')";
  const filterToggle = `view.querySelector('.search-toggle[title="Filter"]')`;
  try {
    const base = await repo.commit('undrawn base', { files: { 'undrawn.txt': TEN_LINES } });
    await repo.branch('drawn', base);
    const blamed = await repo.commit('undrawn blamed', { files: { 'undrawn.txt': TEN_LINES.replace('l2', 'L2') } });
    await graphExtension().exports.handleMessage({ type: 'setRefFilter', filter: ['refs/heads/drawn'] });
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(join(repo.path, 'undrawn.txt')));
    editor.selection = new vscode.Selection(1, 0, 1, 0);

    await vscode.commands.executeCommand('gitGraphSidebar.revealLine');

    await viewReaches(
      `${box}.value === 'hash:${blamed}' && ${filterToggle}.getAttribute('aria-pressed') === 'true' && ${subjectListed('undrawn blamed')}`,
      'undrawn commit not found by a hash search of all branches',
    );
  } finally {
    await evaluateInView(`(${box}.value = '', ${box}.dispatchEvent(new Event('input', { bubbles: true })))`);
    await graphExtension().exports.handleMessage({ type: 'setRefFilter', filter: 'auto' });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

// A hidden commit fails the reload's git log after the commits above it.
async function aFailedReloadKeepsTheRowsUntilRetry(repo: FixtureRepo): Promise<void> {
  const hidden = await repo.commit('hidden');
  await repo.commit('above hidden');
  await vscode.commands.executeCommand('workbench.view.explorer');
  await vscode.commands.executeCommand('gitGraphSidebar.graph.focus');
  await viewReaches(subjectListed('above hidden'), 'commit not listed');
  const banner = "view.querySelector('.git-error[role=alert]')";
  const restore = await repo.hideCommit(hidden);
  try {
    await vscode.commands.executeCommand('gitGraphSidebar.refresh');
    await viewReaches(`${banner}?.querySelector('button')?.textContent === 'Retry' && ${subjectListed('above hidden')}`, 'rows not kept under the error');
  } finally {
    await restore();
  }

  await evaluateInView(`${banner}.querySelector('button').click()`);

  await viewReaches(`${banner} === null && ${subjectListed('above hidden')}`, 'error not cleared by Retry');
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

/** Whether the title of the active editor group, or of the other one, comes to show the ↑/↓ buttons (`shown`) or not. */
async function waitForChangeButtons(shown: boolean, group: 'active' | 'inactive' = 'active'): Promise<boolean> {
  const container = group === 'active' ? '.editor-group-container.active' : '.editor-group-container:not(.active)';
  const query = `document.querySelector('${container} .editor-actions .codicon-arrow-down') !== null`;
  for (let tries = 0; tries < 20; tries++) {
    if ((await evaluate(query)) === shown) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

// Real key presses: only the keybinding service evaluates the `when` clauses.
async function f7StepsOnlyInExtensionDiffs(): Promise<void> {
  const repo = await FixtureRepo.create();
  const editorSettings = vscode.workspace.getConfiguration('workbench.editor');
  try {
    const parent = await repo.commit('add', { files: { 'a.txt': TEN_LINES, 'b.txt': TEN_LINES } });
    const hash = await repo.commit('edit', {
      files: { 'a.txt': TEN_LINES.replace('l2', 'L2').replace('l8', 'L8'), 'b.txt': TEN_LINES.replace('l5', 'L5') },
    });
    await openInGit(repo);
    const revisionOf = (path: string) => (uri: vscode.Uri) => uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(hash);

    // The view's session belongs to the first test's repository, so the diff opens the way the session opens it.
    await openDiff(toDiffRequest(repo.path, { commit: hash, base: parent, parents: [parent] }, { status: 'M', path: 'a.txt' }, true));
    const a = await visibleEditor(revisionOf('/a.txt'));
    assert.ok(await waitForChangeButtons(true), 'no change buttons in the title of an extension diff');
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
    assert.ok(await waitForChangeButtons(false), 'change buttons in the title of a diff of another scheme');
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

    // Inactive groups show editor actions only with this setting.
    await editorSettings.update('alwaysShowEditorActions', true, vscode.ConfigurationTarget.Global);
    await openDiff(toDiffRequest(repo.path, { commit: hash, base: parent, parents: [parent] }, { status: 'M', path: 'a.txt' }, true), {
      viewColumn: vscode.ViewColumn.Beside,
    });
    assert.ok(await waitForChangeButtons(true), 'no change buttons in the title of an extension diff beside a diff of another scheme');
    assert.ok(await waitForChangeButtons(false, 'inactive'), "change buttons in the title of another group's diff of another scheme");
    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    assert.ok(await waitForChangeButtons(false), 'change buttons in the title of a diff of another scheme beside an extension diff');
    assert.ok(await waitForChangeButtons(true, 'inactive'), 'no change buttons in the title of an extension diff in an inactive group');
  } finally {
    await editorSettings.update('alwaysShowEditorActions', undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repo.dispose();
  }
}

// Three commands in one turn: the third arms the hint before the selection events of the first two's cursor moves arrive,
// and before that of the selection set ahead of them.
async function theCursorMovesOfStepsKeepTheNextHintArmed(): Promise<void> {
  const repo = await FixtureRepo.create();
  try {
    const parent = await repo.commit('add', { files: { 'a.txt': TEN_LINES, 'b.txt': TEN_LINES } });
    const hash = await repo.commit('edit', {
      files: { 'a.txt': TEN_LINES.replace('l2', 'L2').replace('l8', 'L8'), 'b.txt': TEN_LINES.replace('l5', 'L5') },
    });
    await openInGit(repo);
    const revisionOf = (path: string) => (uri: vscode.Uri) => uri.scheme === REVISION_SCHEME && uri.path === path && uri.query.includes(hash);
    await openDiff(toDiffRequest(repo.path, { commit: hash, base: parent, parents: [parent] }, { status: 'M', path: 'a.txt' }, true));
    const a = await visibleEditor(revisionOf('/a.txt'));
    a.selection = new vscode.Selection(0, 0, 0, 0);

    await Promise.all([0, 1, 2].map(() => vscode.commands.executeCommand('gitGraphSidebar.nextChange')));
    await sleep(500);
    await vscode.commands.executeCommand('gitGraphSidebar.nextChange');

    await cursorReaches(await visibleEditor(revisionOf('/b.txt')), 4);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repo.dispose();
  }
}

/** Entry point called by @vscode/test-electron inside the extension host. */
export async function run(): Promise<void> {
  // Webview focus, context menus and the diff editors' F7 need the window to hold the focus of the shared display.
  await bringWindowToFront();
  assert.ok(await waitFor(async () => (await evaluate('document.hasFocus()')) === true), 'VS Code window did not get the focus');
  await viewIsShownInSourceControlByDefault();
  await viewMovesWithTheLocationSetting();
  // The launch opens no folder, so the view shows the first repository built-in Git opens: this one.
  const viewRepo = await FixtureRepo.create();
  try {
    await viewShowsNoRepositoryUntilOneOpens(viewRepo);
    await clickingAFileOpensAPreviewDiff(viewRepo);
    await f7InTheSidebarStartsTheReview(viewRepo);
    await theTitleToggleNestsFilesUnderFolders(viewRepo);
    await rowMenusActOnTheirRow(viewRepo);
    await aPressOnARowOpensNoHoverCard(viewRepo);
    await keysWalkTheTree(viewRepo);
    await theHoverCardCoversNoRow();
    await searchFitsDailyUse(viewRepo);
    await showInGraphThenEnterMovesBetweenMatches(viewRepo);
    await aRegexSearchMatchesInItsWorker(viewRepo);
    await theClearButtonEmptiesTheSearch(viewRepo);
    await aFailedReloadKeepsTheRowsUntilRetry(viewRepo);
    await f7OnTheOutgoingRowReviewsItsRange(viewRepo);
    await aMergeRowComparesWithTheChosenParent(viewRepo);
    await theRowMenusCompareCommitsAndTheWorkingTree(viewRepo);
    await thePickerSwitchesTheRepository();
    await openFileHistoryFiltersToTheFile(viewRepo);
    await revealLineShowsItsCommit(viewRepo);
    await revealLineOfAnUndrawnCommitSearchesAllBranches(viewRepo);
  } finally {
    await viewRepo.dispose();
  }
  await f7StepsOnlyInExtensionDiffs();
  await theCursorMovesOfStepsKeepTheNextHintArmed();
}
