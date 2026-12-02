import { basename, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { RepositorySelection } from '../core/repositorySelection';
import type { NoRepositoryReason } from '../protocol';
import { logError } from './log';
import type { API, GitExtension, Repository } from './vendor/git';

/** The repository the graph shows, or why it shows none. */
export type ShownRepository = { readonly repository: Repository; readonly root: string; readonly gitPath: string } | NoRepositoryReason;

/** Follows built-in Git's repositories: the one selected in Source Control or holding the active editor's file, unless one is picked. */
export class Repositories implements vscode.Disposable {
  private readonly selection = new RepositorySelection();
  // Built-in Git hands out a new wrapper on every read; one per root keeps its listeners.
  private readonly open = new Map<string, { readonly repository: Repository; readonly listener: vscode.Disposable }>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: { dispose(): void }[] = [this.changed];
  private api: API | undefined;
  private shownRepository: ShownRepository | undefined;
  private resolveReady: (() => void) | undefined;
  /** Resolves once `shown` is known. */
  readonly ready: Promise<void>;
  readonly onDidChange = this.changed.event;

  constructor(log: vscode.LogOutputChannel) {
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
    this.connect().catch((error: unknown) => {
      logError(log, error);
      this.setShown('noRepository');
    });
  }

  /** Set once `ready` resolves. */
  get shown(): ShownRepository | undefined {
    return this.shownRepository;
  }

  /** The root of the open repository holding `uri`; undefined until `ready`. */
  rootOf(uri: vscode.Uri): string | undefined {
    return this.api?.getRepository(uri)?.rootUri.fsPath;
  }

  /** The open repository holding `uri` and the repository-relative, `/`-separated path; tells the user when there is none. */
  async locateOrInform(uri: vscode.Uri): Promise<{ readonly root: string; readonly path: string } | undefined> {
    await this.ready;
    const root = this.rootOf(uri);
    if (root === undefined) {
      void vscode.window.showInformationMessage(vscode.l10n.t('{0} is in no open Git repository.', uri.fsPath));
      return undefined;
    }
    return { root, path: relative(root, uri.fsPath).split(sep).join('/') };
  }

  /** Built-in Git's git binary; undefined until `ready`. */
  get gitPath(): string | undefined {
    return this.api?.git.path;
  }

  /** Shows `root`, an open repository, for a command that acts on it. */
  switchTo(root: string): void {
    this.selection.switchTo(root);
    this.update();
  }

  /** Lets the user pin a repository, or go back to following the selection with Auto. */
  async pick(): Promise<void> {
    const auto: vscode.QuickPickItem = { label: vscode.l10n.t('Auto'), description: vscode.l10n.t('Follows Source Control and the active editor') };
    const rootByItem = new Map<vscode.QuickPickItem, string>(
      this.selection.roots.map((root) => [{ label: basename(root), description: root, iconPath: new vscode.ThemeIcon('repo') }, root]),
    );
    const picker = vscode.window.createQuickPick();
    picker.placeholder = vscode.l10n.t('Select the repository the graph shows');
    picker.items = [auto, { label: '', kind: vscode.QuickPickItemKind.Separator }, ...rootByItem.keys()];
    picker.activeItems = [[...rootByItem].find(([, root]) => root === this.selection.picked)?.[0] ?? auto];
    const accepted = await new Promise<vscode.QuickPickItem | undefined>((resolve) => {
      picker.onDidAccept(() => {
        resolve(picker.activeItems[0]);
        picker.hide();
      });
      picker.onDidHide(() => {
        resolve(undefined);
        picker.dispose();
      });
      picker.show();
    });
    if (accepted !== undefined) {
      this.selection.pick(rootByItem.get(accepted));
      this.update();
    }
  }

  dispose(): void {
    for (const { listener } of this.open.values()) {
      listener.dispose();
    }
    vscode.Disposable.from(...this.disposables).dispose();
  }

  private async connect(): Promise<void> {
    const git = await gitExtension();
    if (!git.enabled) {
      // Built-in Git stays disabled for good when it finds no git binary, also when `git.enabled` turns it on again.
      const showDisabled = (): void => {
        this.setShown(vscode.workspace.getConfiguration('git').get<unknown>('enabled') === false ? 'noRepository' : 'gitNotFound');
      };
      showDisabled();
      let waiting: vscode.Disposable | undefined;
      await new Promise<void>((resolve) => {
        waiting = vscode.Disposable.from(
          git.onDidChangeEnablement((enabled) => {
            if (enabled) {
              resolve();
            }
          }),
          vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('git.enabled')) {
              showDisabled();
            }
          }),
        );
        this.disposables.push(waiting);
      });
      waiting?.dispose();
      // Git was found; its repositories are known once the scan ends.
      this.setShown('noRepository');
    }
    const api = git.getAPI(1);
    await whenInitialized(api);
    this.api = api;
    this.disposables.push(
      api.onDidOpenRepository((repository) => {
        this.add(repository);
        // Selected, or holding the active editor's file, before built-in Git opened it.
        const root = repository.rootUri.fsPath;
        if (repository.ui.selected || this.editorRoot(vscode.window.activeTextEditor) === root) {
          this.selection.follow(root);
        }
        this.update();
      }),
      api.onDidCloseRepository((repository) => {
        const root = repository.rootUri.fsPath;
        this.open.get(root)?.listener.dispose();
        this.open.delete(root);
        this.selection.closed(root);
        this.update();
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        this.followEditor(editor);
        this.update();
      }),
    );
    for (const repository of api.repositories) {
      this.add(repository);
    }
    this.followEditor(vscode.window.activeTextEditor);
    const selected = api.repositories.find((repository) => repository.ui.selected);
    if (selected !== undefined) {
      this.selection.follow(selected.rootUri.fsPath);
    }
    this.update();
  }

  private add(repository: Repository): void {
    const root = repository.rootUri.fsPath;
    if (this.open.has(root)) {
      return;
    }
    const listener = repository.ui.onDidChange(() => {
      if (repository.ui.selected) {
        this.selection.follow(root);
        this.update();
      }
    });
    this.open.set(root, { repository, listener });
    this.selection.opened(root);
  }

  private followEditor(editor: vscode.TextEditor | undefined): void {
    const root = this.editorRoot(editor);
    if (root !== undefined) {
      this.selection.follow(root);
    }
  }

  private editorRoot(editor: vscode.TextEditor | undefined): string | undefined {
    return editor === undefined ? undefined : this.rootOf(editor.document.uri);
  }

  /** No-op until built-in Git's repositories are known. */
  private update(): void {
    if (this.api === undefined) {
      return;
    }
    const root = this.selection.current;
    const open = root === undefined ? undefined : this.open.get(root);
    this.setShown(root === undefined || open === undefined ? 'noRepository' : { repository: open.repository, root, gitPath: this.api.git.path });
  }

  private setShown(shown: ShownRepository): void {
    const key = (s: ShownRepository | undefined): string | undefined => (typeof s === 'object' ? s.root : s);
    if (key(shown) === key(this.shownRepository)) {
      return;
    }
    this.shownRepository = shown;
    this.resolveReady?.();
    this.changed.fire();
  }
}

async function gitExtension(): Promise<GitExtension> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (extension === undefined) {
    throw new Error('The built-in Git extension is not installed.');
  }
  return extension.activate();
}

export async function gitApi(): Promise<API> {
  return (await gitExtension()).getAPI(1);
}

/** Whether built-in Git has `root` open: the repositories the user opened and trusts. Waits for the initial scan, so diff
 * tabs restored on startup still resolve. */
export async function isOpenRepository(git: API, root: string): Promise<boolean> {
  await whenInitialized(git);
  return git.repositories.some((repository) => repository.rootUri.fsPath === root);
}

/** Built-in Git's repository list is incomplete until its initial scan ends. */
export async function whenInitialized(git: API): Promise<void> {
  if (git.state === 'uninitialized') {
    await new Promise<void>((resolve) => {
      const listener = git.onDidChangeState(() => {
        listener.dispose();
        resolve();
      });
    });
  }
}
