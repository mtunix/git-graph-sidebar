import { isAbsolute, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { readChangeLines } from '../core/changeLines';
import { readShownFiles, type ComparedFiles } from '../core/commitFiles';
import { fromRevisionUri, shownComparison, toDiffRequest, type Comparison } from '../core/revision';
import { shortHash } from '../protocol';
import {
  openAt,
  step,
  type FileEnd,
  type Hint,
  type ReviewCommand,
  type ReviewPosition,
  type ReviewStart,
  type ReviewState,
  type ReviewStep,
} from '../core/reviewNavigator';
import { CursorEchoes } from './cursorEchoes';
import { logError } from './log';
import { diffSideUri, openDiff, rangeName } from './openDiff';
import { gitApi, isOpenRepository } from './repositories';

const HINT_MS = 3000;
/** Context key of the keybindings and title buttons: the active tab is one of this extension's diffs. */
const DIFF_ACTIVE_KEY = 'gitGraphSidebar.diffActive';

type ReviewedChanges = ComparedFiles & {
  readonly repositoryRoot: string;
  readonly gitPath: string;
};

type Review = ReviewedChanges & DiffSides & { readonly state: ReviewState };

/** A diff's sides, as `Uri.toString()`; a working-tree file is the modified side of any number of diffs. */
interface DiffSides {
  readonly original: string;
  /** The modified side. */
  readonly uri: string;
}

/** The file of one of this extension's diffs, and that diff's sides. */
type ShownFile = DiffSides & { readonly position: ReviewPosition };

/** Next/Previous Change in this extension's diffs: drives the review navigator from the active diff editor. */
export class ReviewController implements vscode.Disposable {
  private review: Review | undefined;
  // Commands and cursor events apply in order; a command may wait on git between reading and writing the state.
  private queue: Promise<void> = Promise.resolve();
  private hint: vscode.Disposable | undefined;
  private readonly abort = new AbortController();
  private readonly decoration = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor('editorGhostText.foreground'), fontStyle: 'italic', margin: '0 0 0 3ch' },
  });
  private readonly echoes = new CursorEchoes();
  private readonly selectionListener = vscode.window.onDidChangeTextEditorSelection(({ textEditor, selections }) => {
    const line = (selections[0]?.active.line ?? 0) + 1;
    if (this.echoes.isEchoOrOlder(textEditor.document.uri.toString(), line)) {
      return;
    }
    void this.enqueue(async () => {
      const review = this.review;
      // Commands queued ahead of the event may have moved the cursor on since; the next command reads it anew.
      if (review?.uri === textEditor.document.uri.toString() && textEditor.selection.active.line + 1 === line) {
        await this.apply(textEditor, step(review.state, { type: 'cursorMoved', line }));
      }
    });
  });

  private shown: ShownFile | undefined = shownFile(undefined);
  private diffActive: boolean | undefined;
  private readonly positionEmitter = new vscode.EventEmitter<ReviewPosition | undefined>();
  readonly onDidChangePosition = this.positionEmitter.event;
  private readonly tabListeners = [
    vscode.window.tabGroups.onDidChangeTabs(() => {
      this.updatePosition();
    }),
    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      this.updatePosition();
    }),
  ];

  constructor(private readonly log: vscode.LogOutputChannel) {
    this.updateDiffActive();
  }

  /** The file of the active diff of this extension, or of the last one while its tab stays open. */
  get position(): ReviewPosition | undefined {
    return this.shown?.position;
  }

  /** Opens file `index` at its first change; F7 in the sidebar. */
  start({ index, ...review }: ReviewStart): Promise<void> {
    return this.enqueue(async () => {
      const gitPath = (await gitApi()).git.path;
      this.clearHint();
      await this.openFile({ ...review, gitPath }, index, 'first');
    });
  }

  next(): Promise<void> {
    return this.enqueue(() => this.run({ type: 'next' }));
  }

  previous(): Promise<void> {
    return this.enqueue(() => this.run({ type: 'previous' }));
  }

  dispose(): void {
    this.abort.abort();
    this.clearHint();
    this.decoration.dispose();
    this.selectionListener.dispose();
    this.positionEmitter.dispose();
    for (const listener of this.tabListeners) {
      listener.dispose();
    }
  }

  private updatePosition(): void {
    this.updateDiffActive();
    const shown = shownFile(this.shown);
    if (!sameDiff(shown, this.shown)) {
      this.shown = shown;
      this.positionEmitter.fire(shown?.position);
    }
  }

  private updateDiffActive(): void {
    const active = extensionDiff(vscode.window.tabGroups.activeTabGroup.activeTab?.input) !== undefined;
    if (active !== this.diffActive) {
      this.diffActive = active;
      void vscode.commands.executeCommand('setContext', DIFF_ACTIVE_KEY, active).then(undefined, (error: unknown) => {
        logError(this.log, error);
      });
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      logError(this.log, error);
    });
    return this.queue;
  }

  private async run(command: ReviewCommand): Promise<void> {
    const active = activeDiffEditor();
    if (active === undefined) {
      return;
    }
    const { diff, editor } = active;
    const review = await this.reviewOf(diff, editor);
    if (review === undefined) {
      return;
    }
    this.review = review;
    const line = editor.selection.active.line + 1;
    // The cursor may have moved while another editor had the review.
    if (line !== review.state.cursorLine) {
      await this.apply(editor, step(review.state, { type: 'cursorMoved', line }));
    }
    await this.apply(editor, step(this.review.state, command));
  }

  /** The review of what `diff` compares, positioned at its file; `editor` shows its modified side. */
  private async reviewOf(diff: ShownFile, editor: vscode.TextEditor): Promise<Review | undefined> {
    const cached = this.review !== undefined && sameDiff(this.review, diff) ? this.review : undefined;
    // A working-tree Comparison changes under an open review; commits don't.
    if (cached?.commit !== undefined) {
      return cached;
    }
    const { repositoryRoot, path, ...shown } = diff.position;
    const git = await gitApi();
    // Same trust boundary as the content provider: only repositories the user opened in Git.
    if (!(await isOpenRepository(git, repositoryRoot))) {
      return undefined;
    }
    const gitPath = git.git.path;
    const compared = await readShownFiles(gitPath, repositoryRoot, shown, this.abort.signal);
    if (compared === undefined) {
      return undefined;
    }
    const { files } = compared;
    const index = files.findIndex((f) => f.path === path);
    const change = files[index];
    if (change === undefined) {
      return undefined;
    }
    const changes = await readChangeLines(gitPath, repositoryRoot, compared, change, this.abort.signal);
    const paths = files.map((f) => f.path);
    if (cached !== undefined && isDeepStrictEqual(cached.state.paths, paths) && isDeepStrictEqual(cached.state.changes, changes)) {
      return cached;
    }
    this.clearHint();
    const state: ReviewState = { paths, index, changes, cursorLine: editor.selection.active.line + 1, hint: undefined };
    return { ...compared, repositoryRoot, gitPath, original: diff.original, uri: diff.uri, state };
  }

  private async apply(editor: vscode.TextEditor, { state, effect }: ReviewStep): Promise<void> {
    if (this.review === undefined) {
      return;
    }
    const review = { ...this.review, state };
    this.review = review;
    switch (effect.type) {
      case 'none':
        return;
      case 'showHint':
        this.showHint(editor, review, effect.hint);
        return;
      case 'clearHint':
        this.clearHint();
        return;
      case 'moveCursor':
        this.clearHint();
        moveCursor(editor, effect.line, this.echoes);
        return;
      case 'openFile':
        this.clearHint();
        await this.openFile(review, effect.index, effect.at);
        return;
    }
  }

  private async openFile(review: ReviewedChanges, index: number, at: FileEnd): Promise<void> {
    const file = review.files[index];
    if (file === undefined) {
      return;
    }
    const { gitPath, repositoryRoot, files } = review;
    const changes = await readChangeLines(gitPath, repositoryRoot, review, file, this.abort.signal);
    const { state } = openAt(files.map((f) => f.path), index, changes, at);
    const diff = toDiffRequest(repositoryRoot, review, file, true);
    this.review = { ...review, original: diffSideUri(diff.left).toString(), uri: diffSideUri(diff.right).toString(), state };
    const position = new vscode.Position(state.cursorLine - 1, 0);
    await openDiff(diff, { selection: new vscode.Range(position, position) });
  }

  private showHint(editor: vscode.TextEditor, review: Review, hint: Hint): void {
    this.clearHint();
    const text = hintText(hint, review);
    const end = editor.document.validatePosition(new vscode.Position(review.state.cursorLine - 1, Number.MAX_SAFE_INTEGER));
    editor.setDecorations(this.decoration, [{ range: new vscode.Range(end, end), renderOptions: { after: { contentText: text } } }]);
    const status = vscode.window.setStatusBarMessage(text);
    const timer = setTimeout(() => {
      void this.enqueue(async () => {
        if (this.review !== undefined) {
          await this.apply(editor, step(this.review.state, { type: 'hintTimeout' }));
        }
      });
    }, HINT_MS);
    this.hint = new vscode.Disposable(() => {
      clearTimeout(timer);
      status.dispose();
      editor.setDecorations(this.decoration, []);
    });
  }

  private clearHint(): void {
    this.hint?.dispose();
    this.hint = undefined;
  }
}

/** The active tab's file when it is one of this extension's diffs; else `previous` while its tab stays open. */
function shownFile(previous: ShownFile | undefined): ShownFile | undefined {
  const shown = extensionDiff(vscode.window.tabGroups.activeTabGroup.activeTab?.input);
  if (shown !== undefined) {
    return shown;
  }
  const open = vscode.window.tabGroups.all.some((group) =>
    group.tabs.some((tab) => tab.input instanceof vscode.TabInputTextDiff && sameDiff(previous, diffSides(tab.input))),
  );
  return open ? previous : undefined;
}

/** The file `input` shows when it is one of this extension's diffs: its modified side names the comparison, or, for a
 * working-tree file, its original side does. */
function extensionDiff(input: unknown): ShownFile | undefined {
  if (!(input instanceof vscode.TabInputTextDiff)) {
    return undefined;
  }
  const right = fromRevisionUri(input.modified);
  const left = fromRevisionUri(input.original);
  const file = right ?? (left?.workingTree === true && input.modified.scheme === 'file' ? left : undefined);
  const shown = file === undefined ? undefined : shownComparison(file);
  const path = right?.path ?? (file === undefined ? undefined : repositoryPath(file.repositoryRoot, input.modified.fsPath));
  if (file === undefined || shown === undefined || path === undefined) {
    return undefined;
  }
  return { ...diffSides(input), position: { repositoryRoot: file.repositoryRoot, path, ...shown } };
}

function diffSides({ original, modified }: vscode.TabInputTextDiff): DiffSides {
  return { original: original.toString(), uri: modified.toString() };
}

function sameDiff(a: DiffSides | undefined, b: DiffSides | undefined): boolean {
  return a?.uri === b?.uri && a?.original === b?.original;
}

/** `fsPath` relative to `root`, `/`-separated; undefined outside it. */
function repositoryPath(root: string, fsPath: string): string | undefined {
  const path = relative(root, fsPath);
  return path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) ? undefined : path.split(sep).join('/');
}

/** The active tab when it is one of this extension's diffs, and the editor of its modified side. */
function activeDiffEditor(): { readonly diff: ShownFile; readonly editor: vscode.TextEditor } | undefined {
  const group = vscode.window.tabGroups.activeTabGroup;
  const diff = extensionDiff(group.activeTab?.input);
  if (diff === undefined) {
    return undefined;
  }
  const editors = vscode.window.visibleTextEditors.filter((editor) => editor.document.uri.toString() === diff.uri);
  // A working-tree file may also be open beside its diff.
  const editor = editors.find((e) => e.viewColumn === group.viewColumn) ?? editors[0];
  return editor === undefined ? undefined : { diff, editor };
}

/** `echoes` expects the move's selection event, if the selection changes. */
function moveCursor(editor: vscode.TextEditor, line: number, echoes: CursorEchoes): void {
  const position = editor.document.validatePosition(new vscode.Position(line - 1, 0));
  const selection = new vscode.Selection(position, position);
  if (!editor.selection.isEqual(selection)) {
    echoes.expect(editor.document.uri.toString(), position.line + 1);
  }
  editor.selection = selection;
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

function hintText(hint: Hint, comparison: Comparison): string {
  switch (hint.kind) {
    case 'endOfFile':
      return vscode.l10n.t('End of file — press F7 again for next file: {0}', hint.nextPath);
    case 'startOfFile':
      return vscode.l10n.t('Start of file — press Shift+F7 again for previous file: {0}', hint.previousPath);
    case 'endOfCommit':
      switch (comparison.direction) {
        case undefined:
          return vscode.l10n.t('End of commit {0}', shortHash(comparison.commit));
        case 'comparison':
          return vscode.l10n.t('End of comparison');
        default:
          return vscode.l10n.t('End of {0}', rangeName(comparison.direction));
      }
    case 'startOfCommit':
      switch (comparison.direction) {
        case undefined:
          return vscode.l10n.t('Start of commit {0}', shortHash(comparison.commit));
        case 'comparison':
          return vscode.l10n.t('Start of comparison');
        default:
          return vscode.l10n.t('Start of {0}', rangeName(comparison.direction));
      }
  }
}
