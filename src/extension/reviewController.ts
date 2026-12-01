import * as vscode from 'vscode';
import { readChangeLines } from '../core/changeLines';
import { readCommitFiles } from '../core/commitFiles';
import { fromRevisionUri, REVISION_SCHEME, shortHash, toDiffRequest, toRevisionUri } from '../core/revision';
import { openAt, step, type FileEnd, type Hint, type ReviewCommand, type ReviewState, type ReviewStep } from '../core/reviewNavigator';
import type { FileChange } from '../protocol';
import { gitApi, openDiff } from './graphViewProvider';
import { openRepositoryRoots } from './revisionContentProvider';

const HINT_MS = 3000;

/** The commit and file of the last Next/Previous Change. */
export interface ReviewPosition {
  readonly repositoryRoot: string;
  readonly commit: string;
  readonly path: string;
}

interface Review {
  readonly repositoryRoot: string;
  readonly gitPath: string;
  readonly commit: string;
  readonly parent: string | undefined;
  readonly files: readonly FileChange[];
  /** The diff's modified side, as `Uri.toString()`. */
  readonly uri: string;
  readonly state: ReviewState;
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
  private readonly selectionListener = vscode.window.onDidChangeTextEditorSelection(({ textEditor, selections }) => {
    const line = (selections[0]?.active.line ?? 0) + 1;
    void this.enqueue(async () => {
      const review = this.review;
      if (review?.uri === textEditor.document.uri.toString()) {
        await this.apply(textEditor, step(review.state, { type: 'cursorMoved', line }));
      }
    });
  });

  constructor(private readonly log: vscode.LogOutputChannel) {}

  get position(): ReviewPosition | undefined {
    const file = this.review?.files[this.review.state.index];
    return this.review === undefined || file === undefined
      ? undefined
      : { repositoryRoot: this.review.repositoryRoot, commit: this.review.commit, path: file.path };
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
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      this.log.error(error instanceof Error ? error : String(error));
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
    const commit = file?.revision ?? file?.commit;
    if (file === undefined || commit === undefined) {
      return undefined;
    }
    const git = await gitApi();
    // Same trust boundary as the content provider: only repositories the user opened in Git.
    if (!(await openRepositoryRoots(git)).includes(file.repositoryRoot)) {
      return undefined;
    }
    const { repositoryRoot } = file;
    const gitPath = git.git.path;
    const { parent, files } = await readCommitFiles(gitPath, repositoryRoot, commit, this.abort.signal);
    const index = files.findIndex((f) => f.path === file.path);
    const change = files[index];
    if (change === undefined) {
      return undefined;
    }
    const changes = await readChangeLines(gitPath, repositoryRoot, commit, parent, change, this.abort.signal);
    this.clearHint();
    const paths = files.map((f) => f.path);
    const state: ReviewState = { paths, index, changes, cursorLine: editor.selection.active.line + 1, hint: undefined };
    return { repositoryRoot, gitPath, commit, parent, files, uri, state };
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
        moveCursor(editor, effect.line);
        return;
      case 'openFile':
        this.clearHint();
        await this.openFile(this.review, effect.index, effect.at);
        return;
    }
  }

  private async openFile(review: Review, index: number, at: FileEnd): Promise<void> {
    const file = review.files[index];
    if (file === undefined) {
      return;
    }
    const { gitPath, repositoryRoot, commit, parent } = review;
    const changes = await readChangeLines(gitPath, repositoryRoot, commit, parent, file, this.abort.signal);
    const { state } = openAt(review.state.paths, index, changes, at);
    const diff = toDiffRequest(repositoryRoot, commit, parent, file, true);
    this.review = { ...review, uri: vscode.Uri.from(toRevisionUri(diff.right)).toString(), state };
    const position = new vscode.Position(state.cursorLine - 1, 0);
    await openDiff(diff, new vscode.Range(position, position));
  }

  private showHint(editor: vscode.TextEditor, line: number, hint: Hint): void {
    this.clearHint();
    const text = hintText(hint, this.review?.commit ?? '');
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

/** The modified side of the active tab when it is one of this extension's diffs. */
function activeDiffEditor(): vscode.TextEditor | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (!(input instanceof vscode.TabInputTextDiff) || input.modified.scheme !== REVISION_SCHEME) {
    return undefined;
  }
  const uri = input.modified.toString();
  return vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === uri);
}

function moveCursor(editor: vscode.TextEditor, line: number): void {
  const position = editor.document.validatePosition(new vscode.Position(line - 1, 0));
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

function hintText(hint: Hint, commit: string): string {
  switch (hint.kind) {
    case 'endOfFile':
      return vscode.l10n.t('End of file — press F7 again for next file: {0}', hint.nextPath);
    case 'startOfFile':
      return vscode.l10n.t('Start of file — press Shift+F7 again for previous file: {0}', hint.previousPath);
    case 'endOfCommit':
      return vscode.l10n.t('End of commit {0}', shortHash(commit));
    case 'startOfCommit':
      return vscode.l10n.t('Start of commit {0}', shortHash(commit));
  }
}
