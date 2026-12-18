import * as vscode from 'vscode';
import type { WebviewStrings } from '../protocol';

/** Literal `l10n.t` calls, so the l10n export tool finds every webview string. */
export function webviewStrings(): WebviewStrings {
  return {
    copyHash: vscode.l10n.t('Copy Commit Hash'),
    committer: vscode.l10n.t('Committer'),
    oneFileChanged: vscode.l10n.t('1 file changed'),
    filesChanged: vscode.l10n.t('{0} files changed'),
    incomingChanges: vscode.l10n.t('Incoming Changes'),
    outgoingChanges: vscode.l10n.t('Outgoing Changes'),
    added: vscode.l10n.t('Added'),
    modified: vscode.l10n.t('Modified'),
    deleted: vscode.l10n.t('Deleted'),
    renamedFrom: vscode.l10n.t('Renamed from {0}'),
    graphLabel: vscode.l10n.t('Git Graph'),
    searchCommits: vscode.l10n.t('Search commits'),
    clearSearch: vscode.l10n.t('Clear Search'),
    matchCase: vscode.l10n.t('Match Case'),
    useRegularExpression: vscode.l10n.t('Use Regular Expression'),
    searching: vscode.l10n.t('Searching…'),
    noResults: vscode.l10n.t('No results'),
    oneResult: vscode.l10n.t('1 result'),
    results: vscode.l10n.t('{0} results'),
    noRepository: vscode.l10n.t('No Git repository is open.'),
    gitNotFound: vscode.l10n.t("Git not found. Install it or configure it using the 'git.path' setting."),
    noCommits: vscode.l10n.t('No commits yet.'),
    gitFailed: vscode.l10n.t('Git failed to read the history:'),
    retry: vscode.l10n.t('Retry'),
    repeatedSearchPrefix: vscode.l10n.t('Use {0} only once per search'),
    regexTooSlow: vscode.l10n.t('The regular expression took too long to match'),
    invalidRegex: vscode.l10n.t('Invalid regular expression: {0}'),
    searchAllBranches: vscode.l10n.t('Search all branches'),
    filterResults: vscode.l10n.t('Filter'),
    showInGraph: vscode.l10n.t('Show in Graph'),
    compareWithParent: vscode.l10n.t('Compare with Parent'),
    parentOption: vscode.l10n.t('Parent {0} ({1})'),
    comparison: vscode.l10n.t('Comparison'),
    workingTree: vscode.l10n.t('Working Tree'),
    closeComparison: vscode.l10n.t('Close Comparison'),
    selectedForCompare: vscode.l10n.t('selected for compare'),
  };
}
