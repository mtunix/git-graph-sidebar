import type * as vscode from 'vscode';

/** Logs a rejection reason, which need not be an Error. */
export function logError(log: vscode.LogOutputChannel, error: unknown): void {
  log.error(error instanceof Error ? error : String(error));
}
