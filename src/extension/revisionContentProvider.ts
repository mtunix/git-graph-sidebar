import * as vscode from 'vscode';
import { fromRevisionUri, readRevision } from '../core/revision';
import { gitApi } from './graphViewProvider';
import type { API } from './vendor/git';

/** Serves revision URIs read-only; content providers have no write path. */
export class RevisionContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri, token: vscode.CancellationToken): Promise<string> {
    const file = fromRevisionUri(uri);
    if (file === undefined) {
      throw new Error(`Not a revision URI: ${uri.toString()}`);
    }
    const git = await gitApi();
    // Any link can carry this scheme; built-in Git's repositories are the ones the user opened and trusts.
    if (!(await openRepositoryRoots(git)).includes(file.repositoryRoot)) {
      throw new Error(`Not a repository open in Git: ${file.repositoryRoot}`);
    }
    const abort = new AbortController();
    const cancellation = token.onCancellationRequested(() => {
      abort.abort();
    });
    try {
      const content = await readRevision(git.git.path, file, abort.signal);
      return content.kind === 'binary' ? vscode.l10n.t('Binary file not shown.') : content.text;
    } finally {
      cancellation.dispose();
    }
  }
}

/** Waits for built-in Git's initial repository scan, so diff tabs restored on startup still resolve. */
export async function openRepositoryRoots(git: API): Promise<string[]> {
  if (git.state === 'uninitialized') {
    await new Promise<void>((resolve) => {
      const listener = git.onDidChangeState(() => {
        listener.dispose();
        resolve();
      });
    });
  }
  return git.repositories.map((repository) => repository.rootUri.fsPath);
}
