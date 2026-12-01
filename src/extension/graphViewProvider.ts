import { posix } from 'node:path';
import * as vscode from 'vscode';
import { DEFAULT_PAGE_SIZE, GraphSession } from '../core/graphSession';
import { normalizeRefFilter } from '../core/refs';
import { shortHash, toRevisionUri, type DiffRequest } from '../core/revision';
import { isRefFilter, type RefFilter, type SetRefFilterMessage, type SettingsMessage } from '../protocol';
import { pickRefFilter } from './refFilterPicker';
import type { ReviewController } from './reviewController';
import type { API, GitExtension, Repository } from './vendor/git';
import { webviewStrings } from './webviewStrings';

interface HostedView {
  readonly view: vscode.WebviewView;
  readonly session: Promise<GraphSession | undefined>;
}

/** Hosts each graph webview and pipes its messages to its own GraphSession for the built-in Git's selected repository. */
export class GraphViewProvider implements vscode.WebviewViewProvider {
  /** Source Control view, Activity Bar view; `when` clauses on `gitGraphSidebar.location` show one. */
  static readonly viewIds = ['gitGraphSidebar.graph', 'gitGraphSidebar.activityBarGraph'] as const;
  /** In resolution order; the last one is live. */
  private readonly views = new Set<HostedView>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly workspaceState: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
    private readonly review: ReviewController,
  ) {}

  get visible(): boolean {
    return [...this.views].some(({ view }) => view.visible);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = renderHtml(view.webview, dist);

    const hosted: HostedView = { view, session: createSession(view.webview, this.workspaceState, this.review).catch(this.logError) };
    this.views.add(hosted);
    view.webview.onDidReceiveMessage((message: unknown) => {
      // Every load of the webview, also after it was hidden, starts with `ready`.
      if (isReadyMessage(message)) {
        postSettings(view.webview);
      }
      return this.forward(hosted.session, message);
    });
    const settingsListener = vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`gitGraphSidebar.${SHOW_AUTHOR_AND_DATE}`)) {
        postSettings(view.webview);
      }
    });
    const positionListener = this.review.onDidChangePosition((position) => {
      void hosted.session.then((s) => {
        s?.showReviewPosition(position);
      });
    });
    view.onDidDispose(() => {
      settingsListener.dispose();
      positionListener.dispose();
      this.views.delete(hosted);
      void hosted.session.then((s) => {
        s?.dispose();
      });
    });
  }

  /** Forwards to the live view's session; smoke tests post here to stand in for clicks. */
  handleMessage(message: unknown): Promise<void> {
    return this.forward(this.liveSession(), message);
  }

  private liveSession(): Promise<GraphSession | undefined> | undefined {
    return [...this.views].at(-1)?.session;
  }

  private async forward(session: Promise<GraphSession | undefined> | undefined, message: unknown): Promise<void> {
    try {
      await (await session)?.handle(message);
    } catch (error) {
      this.logError(error);
    }
  }

  /** Picks the shown repository's ref filter, persists it and redraws the graph. */
  selectRefFilter(): Promise<void> {
    return this.pickAndApplyRefFilter().catch(this.logError);
  }

  private async pickAndApplyRefFilter(): Promise<void> {
    const session = await this.liveSession();
    if (session === undefined) {
      return;
    }
    const refs = await session.readRefs();
    const filter = await pickRefFilter(refs, normalizeRefFilter(refs, session.refFilter));
    if (filter === undefined) {
      return;
    }
    await this.workspaceState.update(refFilterKey(session.repositoryRoot), filter === 'auto' ? undefined : filter);
    const message: SetRefFilterMessage = { type: 'setRefFilter', filter };
    await session.handle(message);
  }

  private readonly logError = (error: unknown): undefined => {
    this.log.error(error instanceof Error ? error : String(error));
  };
}

async function createSession(webview: vscode.Webview, workspaceState: vscode.Memento, review: ReviewController): Promise<GraphSession> {
  const git = await gitApi();
  const repository = await selectedRepository(git);
  const repositoryRoot = repository.rootUri.fsPath;
  const session = new GraphSession(
    {
      repositoryRoot,
      gitPath: git.git.path,
      pageSize: pageSize(),
      refFilter: storedRefFilter(workspaceState, refFilterKey(repositoryRoot)),
    },
    (message) => void webview.postMessage(message),
    // A click keeps focus in the view, like a single click in the built-in trees; a double click pins and focuses.
    (diff) => openDiff(diff, { preserveFocus: diff.preview }),
    async (text) => {
      await vscode.env.clipboard.writeText(text);
    },
    (start) => review.start(start),
  );
  session.showReviewPosition(review.position);
  return session;
}

const SHOW_AUTHOR_AND_DATE = 'showAuthorAndDate';

/** Type only; the session validates the rest. */
function isReadyMessage(message: unknown): boolean {
  return typeof message === 'object' && message !== null && 'type' in message && message.type === 'ready';
}

function postSettings(webview: vscode.Webview): void {
  const showAuthorAndDate = vscode.workspace.getConfiguration('gitGraphSidebar').get<unknown>(SHOW_AUTHOR_AND_DATE) === true;
  const message: SettingsMessage = { type: 'settings', showAuthorAndDate };
  void webview.postMessage(message);
}

function refFilterKey(repositoryRoot: string): string {
  return `gitGraphSidebar.refFilter:${repositoryRoot}`;
}

/** Auto is stored as no entry. */
function storedRefFilter(workspaceState: vscode.Memento, key: string): RefFilter {
  const stored = workspaceState.get<unknown>(key);
  return isRefFilter(stored) ? stored : 'auto';
}

/** The schema's minimum is not enforced on read. */
function pageSize(): number {
  const value = vscode.workspace.getConfiguration('gitGraphSidebar').get<unknown>('pageSize');
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : DEFAULT_PAGE_SIZE;
}

/** `options.selection` places the cursor in the modified side. */
export async function openDiff({ commit, left, right, preview }: DiffRequest, options: Omit<vscode.TextDocumentShowOptions, 'preview'> = {}): Promise<void> {
  const title = vscode.l10n.t('{0} ({1})', posix.basename(right.path), shortHash(commit));
  const showOptions: vscode.TextDocumentShowOptions = { ...options, preview };
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from(toRevisionUri(left)), vscode.Uri.from(toRevisionUri(right)), title, showOptions);
}

export async function gitApi(): Promise<API> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (extension === undefined) {
    throw new Error('The built-in Git extension is not installed.');
  }
  return (await extension.activate()).getAPI(1);
}

/** The repository selected in Source Control, or the first one built-in Git opens. */
function selectedRepository(git: API): Promise<Repository> {
  const repository = git.repositories.find((r) => r.ui.selected) ?? git.repositories[0];
  if (repository !== undefined) {
    return Promise.resolve(repository);
  }
  return new Promise((resolve) => {
    const listener = git.onDidOpenRepository((opened) => {
      listener.dispose();
      resolve(opened);
    });
  });
}

function renderHtml(webview: vscode.Webview, dist: vscode.Uri): string {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString();
  const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css')).toString();
  // `<` escaped: a string can't close the data block.
  const strings = JSON.stringify(webviewStrings()).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource}; font-src ${webview.cspSource};">
<link rel="stylesheet" href="${style}">
</head>
<body><script type="application/json" id="strings">${strings}</script><script src="${script}"></script></body>
</html>`;
}
