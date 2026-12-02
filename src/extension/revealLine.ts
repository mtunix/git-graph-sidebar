import * as vscode from 'vscode';
import { blameLine, type BlamedLine } from '../core/blame';
import { errorMessage } from '../core/errorMessage';
import type { GraphViewProvider } from './graphViewProvider';
import { logError } from './log';
import type { Repositories } from './repositories';

/** Reveal Line in Git Graph: the commit that last changed the active editor's cursor line, unsaved edits included. */
export async function revealLine(repositories: Repositories, provider: GraphViewProvider, log: vscode.LogOutputChannel): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.uri.scheme !== 'file') {
    return;
  }
  const { document, selection } = editor;
  const line = selection.active.line + 1;
  const contents = document.getText();
  const located = await repositories.locateOrInform(document.uri);
  const gitPath = repositories.gitPath;
  if (located === undefined || gitPath === undefined) {
    return;
  }
  const { root, path } = located;
  let blamed: BlamedLine;
  try {
    blamed = await blameLine(gitPath, root, path, line, contents, new AbortController().signal);
  } catch (error) {
    logError(log, error);
    void vscode.window.showErrorMessage(vscode.l10n.t('Reveal Line failed: {0}', errorMessage(error)));
    return;
  }
  if (blamed === 'uncommitted') {
    void vscode.window.showInformationMessage(vscode.l10n.t('Line {0} is not committed yet.', line));
    return;
  }
  await provider.revealCommit(root, blamed.commit, blamed.path);
}
