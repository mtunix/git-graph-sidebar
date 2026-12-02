import * as vscode from 'vscode';
import { DEFAULT_PAGE_SIZE, GraphSession, type FileView, type ShownChanges } from '../core/graphSession';
import { normalizeRefFilter } from '../core/refs';
import { toRevisionUri } from '../core/revision';
import { rememberSearch, searchHistoryOf } from '../core/searchHistory';
import {
  badgeModeOf,
  fileLayoutOf,
  isRefFilter,
  isTreeFocusMessage,
  parseRowMenuCommand,
  parseWebviewMessage,
  type EmptyStateMessage,
  type NoRepositoryReason,
  type FileLayout,
  type RefFilter,
  type RowMenuContext,
  type SearchHistoryMessage,
  type SetRefFilterMessage,
  type SettingsMessage,
  type ShowHoverMessage,
  type ShowSearchMessage,
  type WebviewMessage,
} from '../protocol';
import { logError } from './log';
import { openDiff } from './openDiff';
import { PendingAction } from './pendingAction';
import { pickRefFilter } from './refFilterPicker';
import type { Repositories } from './repositories';
import type { ReviewController } from './reviewController';
import { webviewStrings } from './webviewStrings';

interface HostedView {
  readonly view: vscode.WebviewView;
  /** Absent while no repository is shown. */
  session: GraphSession | undefined;
  /** Built-in Git's change events for the session's repository. */
  sessionSubscription: vscode.Disposable | undefined;
  rendered: boolean;
  /** Since its page's `ready`; a page still loading, or hidden, drops messages. */
  loaded: boolean;
}

/** Hosts each graph webview and pipes its messages to its own GraphSession for the shown repository. */
export class GraphViewProvider implements vscode.WebviewViewProvider {
  /** Source Control view, Activity Bar view; `when` clauses on `gitGraphSidebar.location` show one. */
  static readonly viewIds = ['gitGraphSidebar.graph', 'gitGraphSidebar.activityBarGraph'] as const;
  /** In resolution order; the last one is live. */
  private readonly views = new Set<HostedView>();
  /** A command's action on `root`'s graph. */
  private readonly pending = new PendingAction<{ readonly root: string; readonly run: (hosted: HostedView, session: GraphSession) => void }>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly workspaceState: vscode.Memento,
    private readonly globalState: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
    private readonly review: ReviewController,
    private readonly repositories: Repositories,
  ) {
    repositories.onDidChange(() => {
      for (const hosted of this.views) {
        this.show(hosted);
      }
    });
  }

  get visible(): boolean {
    return [...this.views].some(({ view }) => view.visible);
  }

  async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
    view.webview.options = { enableScripts: true, localResourceRoots: [this.dist] };
    const hosted: HostedView = { view, session: undefined, sessionSubscription: undefined, rendered: false, loaded: false };
    this.views.add(hosted);
    view.webview.onDidReceiveMessage((raw: unknown) => {
      if (isTreeFocusMessage(raw)) {
        return setTreeFocus(raw.focused).catch(this.logError);
      }
      let message: WebviewMessage;
      try {
        message = parseWebviewMessage(raw);
      } catch (error) {
        this.logError(error);
        return undefined;
      }
      // Every load of the webview, also after it was hidden, starts with `ready`.
      if (message.type === 'ready') {
        this.postSettings(view.webview);
        this.postSearchHistory(view.webview);
        const shown = this.repositories.shown;
        if (typeof shown === 'string') {
          postEmptyState(view.webview, shown);
        }
        hosted.loaded = true;
      }
      if (message.type === 'search' && message.text.trim() !== '') {
        this.recordSearch(message.text);
      }
      const forwarded = this.forward(hosted.session, message);
      // After the session took `ready`, which starts the history a reveal pages through.
      if (message.type === 'ready') {
        this.runPending(hosted);
      }
      return forwarded;
    });
    // Hidden without `retainContextWhenHidden`, the page is gone; shown again, it loads anew.
    view.onDidChangeVisibility(() => {
      if (!view.visible) {
        hosted.loaded = false;
        this.pending.drop(view.viewType);
      }
    });
    const positionListener = this.review.onDidChangePosition((position) => {
      hosted.session?.showReviewPosition(position);
    });
    view.onDidDispose(() => {
      positionListener.dispose();
      this.views.delete(hosted);
      void setTreeFocus(false).catch(this.logError);
      closeSession(hosted);
    });
    // The page carries the repository, so it renders once that is known.
    await this.repositories.ready;
    if (this.views.has(hosted) && !hosted.rendered) {
      this.show(hosted);
    }
  }

  /** Another repository reloads the page, which drops the previous repository's webview state. */
  private show(hosted: HostedView): void {
    const shown = this.repositories.shown;
    if (shown === undefined) {
      return;
    }
    const { webview } = hosted.view;
    const root = typeof shown === 'string' ? undefined : shown.root;
    if (hosted.rendered && hosted.session?.repositoryRoot === root) {
      if (typeof shown === 'string') {
        postEmptyState(webview, shown);
      }
      return;
    }
    closeSession(hosted);
    if (typeof shown !== 'string') {
      const session = createSession(shown, webview, this.workspaceState, this.review, this.log);
      hosted.session = session;
      // Fires after every git status run; the session reloads only when a ref moved.
      hosted.sessionSubscription = shown.repository.state.onDidChange(() => void this.logFailure(session.repositoryChanged()));
    }
    webview.html = renderHtml(webview, this.dist, root);
    hosted.rendered = true;
    hosted.loaded = false;
  }

  private get dist(): vscode.Uri {
    return vscode.Uri.joinPath(this.extensionUri, 'dist');
  }

  /** Keeps every view and the layout toggle in the view title in step with the settings. */
  watchSettings(): vscode.Disposable {
    this.broadcastSettings();
    return vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration(`gitGraphSidebar.${SHOW_AUTHOR_AND_DATE}`) ||
        event.affectsConfiguration('scm.defaultViewMode') ||
        event.affectsConfiguration('scm.graph.badges') ||
        event.affectsConfiguration('scm.compactFolders')
      ) {
        this.broadcastSettings();
      }
      if (event.affectsConfiguration('scm.graph.showIncomingChanges') || event.affectsConfiguration('scm.graph.showOutgoingChanges')) {
        for (const { session } of this.views) {
          void this.logFailure(session?.showChanges(shownChangesSetting()));
        }
      }
    });
  }

  private get fileLayout(): FileLayout {
    return fileLayoutOf(this.globalState.get<unknown>(FILE_LAYOUT_KEY), vscode.workspace.getConfiguration('scm').get<unknown>('defaultViewMode'));
  }

  async setFileLayout(layout: FileLayout): Promise<void> {
    await this.globalState.update(FILE_LAYOUT_KEY, layout);
    this.broadcastSettings();
  }

  private broadcastSettings(): void {
    void vscode.commands.executeCommand('setContext', FILE_LAYOUT_KEY, this.fileLayout);
    for (const { view } of this.views) {
      this.postSettings(view.webview);
    }
  }

  private postSettings(webview: vscode.Webview): void {
    const showAuthorAndDate = vscode.workspace.getConfiguration('gitGraphSidebar').get<unknown>(SHOW_AUTHOR_AND_DATE) === true;
    const scm = vscode.workspace.getConfiguration('scm');
    const message: SettingsMessage = {
      type: 'settings',
      showAuthorAndDate,
      fileLayout: this.fileLayout,
      badges: badgeModeOf(scm.get<unknown>('graph.badges')),
      compactFolders: scm.get<unknown>('compactFolders') !== false,
    };
    void webview.postMessage(message);
  }

  private get searchHistory(): string[] {
    return searchHistoryOf(this.workspaceState.get<unknown>(SEARCH_HISTORY_KEY));
  }

  private recordSearch(text: string): void {
    void this.workspaceState.update(SEARCH_HISTORY_KEY, rememberSearch(this.searchHistory, text)).then(undefined, this.logError);
    for (const { view } of this.views) {
      this.postSearchHistory(view.webview);
    }
  }

  private postSearchHistory(webview: vscode.Webview): void {
    const message: SearchHistoryMessage = { type: 'searchHistory', entries: this.searchHistory };
    void webview.postMessage(message);
  }

  /** Shows `root`'s graph with `text` in the search box, run in Filter mode as if typed. */
  showSearch(root: string, text: string): Promise<void> {
    return this.showGraph(root, (hosted) => {
      const message: ShowSearchMessage = { type: 'showSearch', text };
      void hosted.view.webview.postMessage(message);
    });
  }

  /** Shows `root`'s graph scrolled to the commit, its file `path` marked. */
  revealCommit(root: string, hash: string, path: string): Promise<void> {
    return this.showGraph(root, (_, session) => void this.logFailure(session.revealCommit(hash, path)));
  }

  /** Shows `root`'s graph and runs `run` on it once its page is ready. */
  private async showGraph(root: string, run: (hosted: HostedView, session: GraphSession) => void): Promise<void> {
    this.repositories.switchTo(root);
    const [scmView, activityBarView] = GraphViewProvider.viewIds;
    const viewId = vscode.workspace.getConfiguration('gitGraphSidebar').get<unknown>('location') === 'activityBar' ? activityBarView : scmView;
    const release = this.pending.hold(viewId, { root, run });
    try {
      await vscode.commands.executeCommand(`${viewId}.focus`);
    } catch (error) {
      release();
      throw error;
    }
    const hosted = [...this.views].find(({ view }) => view.viewType === viewId);
    if (hosted !== undefined) {
      this.runPending(hosted);
    }
  }

  /** A page showing another repository by then drops the action: it was for the file's repository. */
  private runPending(hosted: HostedView): void {
    const pending = hosted.loaded ? this.pending.take(hosted.view.viewType) : undefined;
    if (pending !== undefined && hosted.session?.repositoryRoot === pending.root) {
      pending.run(hosted, hosted.session);
    }
  }

  /** Forwards a row menu's command to the session of the view the menu opened in. */
  handleRowCommand(context: unknown, toMessage: (row: RowMenuContext) => WebviewMessage | undefined): Promise<void> {
    const parsed = parseRowMenuCommand(context);
    const message = parsed === undefined ? undefined : toMessage(parsed.row);
    if (parsed === undefined || message === undefined) {
      this.logError(new Error(`Unsupported row menu context: ${JSON.stringify(context)}`));
      return Promise.resolve();
    }
    const hosted = [...this.views].find(({ view }) => view.viewType === parsed.webview);
    return this.forward(hosted?.session, message);
  }

  /** Forwards to the live view's session; smoke tests post here to stand in for clicks. */
  handleMessage(message: unknown): Promise<void> {
    return this.forward(this.liveView()?.session, message);
  }

  private liveView(): HostedView | undefined {
    return [...this.views].at(-1);
  }

  refresh(): Promise<void> {
    return this.logFailure(this.liveView()?.session?.refresh());
  }

  /** Fetches all remotes of the shown repository through built-in Git, which asks for credentials as usual. */
  async fetch(): Promise<void> {
    const live = this.liveView();
    const session = live?.session;
    const shown = this.repositories.shown;
    if (live === undefined || session === undefined || typeof shown !== 'object') {
      return;
    }
    try {
      await vscode.window.withProgress({ location: { viewId: live.view.viewType } }, () => shown.repository.fetch({ all: true }));
    } catch (error) {
      this.logError(error);
      void vscode.window.showErrorMessage(vscode.l10n.t('Fetch failed: {0}', gitErrorDetail(error)));
      return;
    }
    await this.logFailure(session.repositoryChanged());
  }

  private forward(session: GraphSession | undefined, message: unknown): Promise<void> {
    return this.logFailure(session?.handle(message));
  }

  private async logFailure(task: Promise<void> | undefined): Promise<void> {
    try {
      await task;
    } catch (error) {
      this.logError(error);
    }
  }

  /** Every view gets it: the API doesn't say which one has focus. */
  showHover(): void {
    const message: ShowHoverMessage = { type: 'showHover' };
    for (const { view } of this.views) {
      void view.webview.postMessage(message);
    }
  }

  /** Picks the shown repository's ref filter, persists it and redraws the graph. */
  selectRefFilter(): Promise<void> {
    return this.pickAndApplyRefFilter().catch(this.logError);
  }

  private async pickAndApplyRefFilter(): Promise<void> {
    const session = this.liveView()?.session;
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
    logError(this.log, error);
  };
}

function closeSession(hosted: HostedView): void {
  hosted.session?.dispose();
  hosted.sessionSubscription?.dispose();
  hosted.session = undefined;
  hosted.sessionSubscription = undefined;
}

function createSession(
  { root, gitPath }: { readonly root: string; readonly gitPath: string },
  webview: vscode.Webview,
  workspaceState: vscode.Memento,
  review: ReviewController,
  log: vscode.LogOutputChannel,
): GraphSession {
  const session = new GraphSession(
    {
      repositoryRoot: root,
      gitPath,
      pageSize: pageSize(),
      refFilter: storedRefFilter(workspaceState, refFilterKey(root)),
      shownChanges: shownChangesSetting(),
    },
    {
      post: (message) => {
        // The view shows git's error; the log keeps it.
        if (message.type === 'emptyState' && message.reason === 'gitFailed') {
          log.error(message.message);
        } else if (message.type === 'gitError' && message.error !== undefined) {
          log.error(message.error.message);
        }
        void webview.postMessage(message);
      },
      // A click keeps focus in the view, like a single click in the built-in trees; a double click pins and focuses.
      openDiff: (diff) => openDiff(diff, { preserveFocus: diff.preview }),
      copy: async (text) => {
        await vscode.env.clipboard.writeText(text);
      },
      startReview: (start) => review.start(start),
      showFile,
      openExternal: async (url) => {
        await vscode.env.openExternal(vscode.Uri.parse(url, true));
      },
    },
  );
  session.showReviewPosition(review.position);
  return session;
}

async function showFile(file: FileView): Promise<void> {
  switch (file.kind) {
    case 'revision':
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.from(toRevisionUri(file.file)));
      return;
    case 'workingTree': {
      const uri = vscode.Uri.file(file.path);
      if (!file.reveal) {
        await vscode.commands.executeCommand('vscode.open', uri);
      } else if (vscode.workspace.getWorkspaceFolder(uri) === undefined) {
        // The Explorer shows workspace folders only; a repository above the folder has files outside it.
        void vscode.window.showInformationMessage(vscode.l10n.t('{0} is outside the workspace folders.', file.path));
      } else {
        await vscode.commands.executeCommand('revealInExplorer', uri);
      }
      return;
    }
    case 'missing':
      void vscode.window.showInformationMessage(vscode.l10n.t('{0} is no longer a file in the working tree.', file.path));
      return;
  }
}

const SHOW_AUTHOR_AND_DATE = 'showAuthorAndDate';
/** Workspace state key; one history for every repository of the workspace. */
const SEARCH_HISTORY_KEY = 'gitGraphSidebar.searchHistory';
/** Global state key and context key of the menus' `when` clauses. */
const FILE_LAYOUT_KEY = 'gitGraphSidebar.fileLayout';

/** Context key for keybindings that act on the focused row; `focusedView` stays unset while a webview has focus. */
async function setTreeFocus(focused: boolean): Promise<void> {
  await vscode.commands.executeCommand('setContext', 'gitGraphSidebar.treeFocus', focused);
}

function postEmptyState(webview: vscode.Webview, reason: NoRepositoryReason): void {
  const message: EmptyStateMessage = { type: 'emptyState', reason };
  void webview.postMessage(message);
}

/** Built-in Git rejects with a GitError, which is no Error and carries git's own message in `stderr`. */
function gitErrorDetail(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    if ('stderr' in error && typeof error.stderr === 'string' && error.stderr.trim() !== '') {
      return error.stderr.trim();
    }
    if ('message' in error && typeof error.message === 'string') {
      return error.message;
    }
  }
  return String(error);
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

/** VS Code versions without these settings read as unset: both rows shown. */
function shownChangesSetting(): ShownChanges {
  const scm = vscode.workspace.getConfiguration('scm');
  return { incoming: scm.get<unknown>('graph.showIncomingChanges') !== false, outgoing: scm.get<unknown>('graph.showOutgoingChanges') !== false };
}

/** `repositoryRoot` keys the webview state to the repository; absent while none is shown. */
function renderHtml(webview: vscode.Webview, dist: vscode.Uri, repositoryRoot: string | undefined): string {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString();
  const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css')).toString();
  return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource}; font-src ${webview.cspSource};">
<link rel="stylesheet" href="${style}">
</head>
<body>${dataBlock('strings', webviewStrings())}${dataBlock('repository', repositoryRoot ?? null)}<script src="${script}"></script></body>
</html>`;
}

/** `<` escaped: a string can't close the block. */
function dataBlock(id: string, value: unknown): string {
  return `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
}
