import * as vscode from 'vscode';
import { fromRevisionUri, readRevision } from '../core/revision';
import { gitApi, isOpenRepository } from './repositories';

/** Serves revision URIs read-only; content providers have no write path. */
export class RevisionContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri, token: vscode.CancellationToken): Promise<string> {
    const file = fromRevisionUri(uri);
    if (file === undefined) {
      throw new Error(`Not a revision URI: ${uri.toString()}`);
    }
    const git = await gitApi();
    // Any link can carry this scheme; built-in Git's repositories are the ones the user opened and trusts.
    if (!(await isOpenRepository(git, file.repositoryRoot))) {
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
