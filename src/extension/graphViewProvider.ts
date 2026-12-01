import { posix } from 'node:path';
import * as vscode from 'vscode';
import { DEFAULT_PAGE_SIZE, GraphSession } from '../core/graphSession';
import { shortHash, toRevisionUri, type DiffRequest } from '../core/revision';
import type { API, GitExtension, Repository } from './vendor/git';

/** Hosts the webview and pipes its messages to a GraphSession for the built-in Git's selected repository. */
export class GraphViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'gitGraphSidebar.graph';
  private view: vscode.WebviewView | undefined;
  private session: Promise<GraphSession | undefined> = Promise.resolve(undefined);

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  get visible(): boolean {
    return this.view?.visible === true;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = renderHtml(view.webview, dist);

    const session = createSession(view.webview).catch(this.logError);
    this.session = session;
    view.webview.onDidReceiveMessage((message: unknown) => this.handleMessage(message));
    view.onDidDispose(() => {
      void session.then((s) => {
        s?.dispose();
      });
    });
  }

  /** Where webview messages go; smoke tests post here to stand in for clicks. */
  async handleMessage(message: unknown): Promise<void> {
    try {
      await (await this.session)?.handle(message);
    } catch (error) {
      this.logError(error);
    }
  }

  private readonly logError = (error: unknown): undefined => {
    this.log.error(error instanceof Error ? error : String(error));
  };
}

async function createSession(webview: vscode.Webview): Promise<GraphSession> {
  const git = await gitApi();
  const repository = await selectedRepository(git);
  return new GraphSession(
    { repositoryRoot: repository.rootUri.fsPath, gitPath: git.git.path, pageSize: pageSize() },
    (message) => void webview.postMessage(message),
    openDiff,
  );
}

/** The schema's minimum is not enforced on read. */
function pageSize(): number {
  const value = vscode.workspace.getConfiguration('gitGraphSidebar').get<unknown>('pageSize');
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : DEFAULT_PAGE_SIZE;
}

/** `selection` places the cursor in the modified side. */
export async function openDiff({ commit, left, right, preview }: DiffRequest, selection?: vscode.Range): Promise<void> {
  const title = vscode.l10n.t('{0} ({1})', posix.basename(right.path), shortHash(commit));
  const options: vscode.TextDocumentShowOptions = selection === undefined ? { preview } : { preview, selection };
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from(toRevisionUri(left)), vscode.Uri.from(toRevisionUri(right)), title, options);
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
  return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource}; font-src ${webview.cspSource};">
<link rel="stylesheet" href="${style}">
</head>
<body><script src="${script}"></script></body>
</html>`;
}
