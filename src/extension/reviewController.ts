import * as vscode from 'vscode';
import { readChangeLines } from '../core/changeLines';
import { readCommitFiles, readComparedFiles, type ComparedFiles } from '../core/commitFiles';
import { fromRevisionUri, REVISION_SCHEME, shortHash, toDiffRequest, toRevisionUri, type Comparison, type RevisionFile } from '../core/revision';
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
import { logError } from './log';
import { openDiff, rangeName } from './openDiff';
import { gitApi, isOpenRepository } from './repositories';

const HINT_MS = 3000;

interface ReviewedChanges extends ComparedFiles {
  readonly repositoryRoot: string;
  readonly gitPath: string;
}

interface Review extends ReviewedChanges {
  /** The diff's modified side, as `Uri.toString()`. */
  readonly uri: string;
  readonly state: ReviewState;
}

/** The selection event of a cursor move of ours; `uri` is the document's `Uri.toString()`. */
interface Echo {
  readonly uri: string;
  readonly line: number;
}

/** The file of one of this extension's diffs, and that diff's modified side as `Uri.toString()`. */
interface ShownFile {
  readonly uri: string;
  readonly position: ReviewPosition;
}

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
  /** The selection event `moveCursor` still owes; it arrives late, possibly after the next command armed a hint. */
  private echo: Echo | undefined;
  private readonly selectionListener = vscode.window.onDidChangeTextEditorSelection(({ textEditor, selections }) => {
    const line = (selections[0]?.active.line ?? 0) + 1;
    const echo = this.echo;
    if (echo?.uri === textEditor.document.uri.toString()) {
      this.echo = undefined;
      if (echo.line === line) {
        return;
      }
    }
    void this.enqueue(async () => {
      const review = this.review;
      if (review?.uri === textEditor.document.uri.toString()) {
        await this.apply(textEditor, step(review.state, { type: 'cursorMoved', line }));
      }
    });
  });

  private shown: ShownFile | undefined = shownFile(undefined);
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

  constructor(private readonly log: vscode.LogOutputChannel) {}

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
    const shown = shownFile(this.shown);
    if (shown?.uri !== this.shown?.uri) {
      this.shown = shown;
      this.positionEmitter.fire(shown?.position);
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      logError(this.log, error);
    });
    return this.queue;
  }

  private async run(command: ReviewCommand): Promise<void> {
    const editor = activeDiffEditor();
    if (editor === undefined) {
      return;
    }
    const review = await this.reviewOf(editor);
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

  /** The review of the commit `editor`'s diff belongs to, positioned at its file. */
  private async reviewOf(editor: vscode.TextEditor): Promise<Review | undefined> {
    const uri = editor.document.uri.toString();
    if (this.review?.uri === uri) {
      return this.review;
    }
    const file = fromRevisionUri(editor.document.uri);
    const shown = file === undefined ? undefined : shownComparison(file);
    if (file === undefined || shown === undefined) {
      return undefined;
    }
    const git = await gitApi();
    // Same trust boundary as the content provider: only repositories the user opened in Git.
    if (!(await isOpenRepository(git, file.repositoryRoot))) {
      return undefined;
    }
    const { repositoryRoot } = file;
    const gitPath = git.git.path;
    const { commit, direction, base } = shown;
    const compared =
      direction === undefined
        ? await readCommitFiles(gitPath, repositoryRoot, commit, this.abort.signal)
        : await readComparedFiles(gitPath, repositoryRoot, { commit, direction, base }, this.abort.signal);
    const { files } = compared;
    const index = files.findIndex((f) => f.path === file.path);
    const change = files[index];
    if (change === undefined) {
      return undefined;
    }
    const changes = await readChangeLines(gitPath, repositoryRoot, compared, change, this.abort.signal);
    this.clearHint();
    const paths = files.map((f) => f.path);
    const state: ReviewState = { paths, index, changes, cursorLine: editor.selection.active.line + 1, hint: undefined };
    return { ...compared, repositoryRoot, gitPath, uri, state };
  }

  private async apply(editor: vscode.TextEditor, { state, effect }: ReviewStep): Promise<void> {
    if (this.review === undefined) {
      return;
    }
    this.review = { ...this.review, state };
    switch (effect.type) {
      case 'none':
        return;
      case 'showHint':
        this.showHint(editor, state.cursorLine, effect.hint);
        return;
      case 'clearHint':
        this.clearHint();
        return;
      case 'moveCursor':
        this.clearHint();
        this.echo = moveCursor(editor, effect.line);
        return;
      case 'openFile':
        this.clearHint();
        await this.openFile(this.review, effect.index, effect.at);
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
    this.review = { ...review, uri: vscode.Uri.from(toRevisionUri(diff.right)).toString(), state };
    const position = new vscode.Position(state.cursorLine - 1, 0);
    await openDiff(diff, { selection: new vscode.Range(position, position) });
  }

  private showHint(editor: vscode.TextEditor, line: number, hint: Hint): void {
    this.clearHint();
    const text = hintText(hint, this.review ?? { commit: '', base: undefined });
    const end = editor.document.validatePosition(new vscode.Position(line - 1, Number.MAX_SAFE_INTEGER));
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
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (input instanceof vscode.TabInputTextDiff) {
    const file = fromRevisionUri(input.modified);
    const shown = file === undefined ? undefined : shownComparison(file);
    if (file !== undefined && shown !== undefined) {
      const { commit, direction } = shown;
      const position = { repositoryRoot: file.repositoryRoot, commit, path: file.path, ...(direction === undefined ? {} : { direction }) };
      return { uri: input.modified.toString(), position };
    }
  }
  const open = vscode.window.tabGroups.all.some((group) =>
    group.tabs.some((tab) => tab.input instanceof vscode.TabInputTextDiff && tab.input.modified.toString() === previous?.uri),
  );
  return open ? previous : undefined;
}

/** The modified side of the active tab when it is one of this extension's diffs. */
function activeDiffEditor(): vscode.TextEditor | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (!(input instanceof vscode.TabInputTextDiff) || input.modified.scheme !== REVISION_SCHEME) {
    return undefined;
  }
  const uri = input.modified.toString();
  return vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === uri);
}

/** Returns the selection event the move owes, if the selection changes. */
function moveCursor(editor: vscode.TextEditor, line: number): Echo | undefined {
  const position = editor.document.validatePosition(new vscode.Position(line - 1, 0));
  const selection = new vscode.Selection(position, position);
  const echo = editor.selection.isEqual(selection) ? undefined : { uri: editor.document.uri.toString(), line: position.line + 1 };
  editor.selection = selection;
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return echo;
}

/** The commit or range a diff's right side shows; `base` is a range's only: a commit's is its first parent, to look up. */
function shownComparison(file: RevisionFile): (Omit<Comparison, 'base'> & { readonly base?: string }) | undefined {
  const commit = file.revision ?? file.commit;
  if (commit === undefined) {
    return undefined;
  }
  const { direction, base } = file;
  return { commit, ...(direction === undefined ? {} : { direction }), ...(base === undefined ? {} : { base }) };
}

function hintText(hint: Hint, { commit, direction }: Comparison): string {
  switch (hint.kind) {
    case 'endOfFile':
      return vscode.l10n.t('End of file — press F7 again for next file: {0}', hint.nextPath);
    case 'startOfFile':
      return vscode.l10n.t('Start of file — press Shift+F7 again for previous file: {0}', hint.previousPath);
    case 'endOfCommit':
      return direction === undefined ? vscode.l10n.t('End of commit {0}', shortHash(commit)) : vscode.l10n.t('End of {0}', rangeName(direction));
    case 'startOfCommit':
      return direction === undefined ? vscode.l10n.t('Start of commit {0}', shortHash(commit)) : vscode.l10n.t('Start of {0}', rangeName(direction));
  }
}
