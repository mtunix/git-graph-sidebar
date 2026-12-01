import * as vscode from 'vscode';
import { DEFAULT_PAGE_SIZE, GraphSession } from '../core/graphSession';
import type { API, GitExtension, Repository } from './vendor/git';

/** Hosts the webview and pipes its messages to a GraphSession for the built-in Git's selected repository. */
export class GraphViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'gitGraphSidebar.graph';
  private view: vscode.WebviewView | undefined;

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

    const logError = (error: unknown): undefined => {
      this.log.error(error instanceof Error ? error : String(error));
    };
    const session = createSession(view.webview).catch(logError);
    view.webview.onDidReceiveMessage((message: unknown) => {
      session.then((s) => s?.handle(message)).catch(logError);
    });
    view.onDidDispose(() => {
      void session.then((s) => {
        s?.dispose();
      });
    });
  }
}

async function createSession(webview: vscode.Webview): Promise<GraphSession> {
  const git = await gitApi();
  const repository = await selectedRepository(git);
  return new GraphSession(
    { repositoryRoot: repository.rootUri.fsPath, gitPath: git.git.path, pageSize: DEFAULT_PAGE_SIZE },
    (message) => void webview.postMessage(message),
  );
}

async function gitApi(): Promise<API> {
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource};">
<link rel="stylesheet" href="${style}">
</head>
<body><script src="${script}"></script></body>
</html>`;
}
