import { basename, posix } from 'node:path';
import * as vscode from 'vscode';
import { toRevisionUri, type Comparison, type DiffRequest, type RevisionFile, type WorkingTreeFile } from '../core/revision';
import { shortHash, type ChangesDirection } from '../protocol';

/** `options.selection` places the cursor in the modified side. */
export async function openDiff({ comparison, left, right, preview }: DiffRequest, options: Omit<vscode.TextDocumentShowOptions, 'preview'> = {}): Promise<void> {
  const name = 'absolutePath' in right ? basename(right.absolutePath) : posix.basename(right.path);
  const title = vscode.l10n.t('{0} ({1})', name, comparisonName(comparison));
  const showOptions: vscode.TextDocumentShowOptions = { ...options, preview };
  await vscode.commands.executeCommand('vscode.diff', diffSideUri(left), diffSideUri(right), title, showOptions);
}

export function diffSideUri(side: RevisionFile | WorkingTreeFile): vscode.Uri {
  return 'absolutePath' in side ? vscode.Uri.file(side.absolutePath) : vscode.Uri.from(toRevisionUri(side));
}

/** A commit, or a merge against a parent other than its first as git writes the range: `parent..merge`; a changes row's
 * title; a Comparison's two sides. */
function comparisonName(comparison: Comparison): string {
  switch (comparison.direction) {
    case undefined: {
      const { commit, base, parents } = comparison;
      return base === undefined || base === parents[0] ? shortHash(commit) : `${shortHash(base)}..${shortHash(commit)}`;
    }
    case 'comparison': {
      const { commit, base } = comparison;
      return `${shortHash(base)} ↔ ${commit === undefined ? vscode.l10n.t('Working Tree') : shortHash(commit)}`;
    }
    default:
      return rangeName(comparison.direction);
  }
}

/** As the graph's changes row is titled. */
export function rangeName(direction: ChangesDirection): string {
  return direction === 'incoming' ? vscode.l10n.t('Incoming Changes') : vscode.l10n.t('Outgoing Changes');
}
