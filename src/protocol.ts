/** Messages between the webview and the graph session. Bump the version on any breaking change. */
export const PROTOCOL_VERSION = 1;

export interface CommitRow {
  readonly hash: string;
  readonly subject: string;
}

/** Webview → host: the webview is mounted and needs the current state. */
export interface ReadyMessage {
  readonly type: 'ready';
  readonly protocolVersion: number;
}

export type WebviewMessage = ReadyMessage;

/** Host → webview: replaces all rows. */
export interface RowsMessage {
  readonly type: 'rows';
  readonly rows: readonly CommitRow[];
}

export type HostMessage = RowsMessage;

export function parseWebviewMessage(value: unknown): WebviewMessage {
  if (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'ready' &&
    'protocolVersion' in value &&
    value.protocolVersion === PROTOCOL_VERSION
  ) {
    return { type: 'ready', protocolVersion: PROTOCOL_VERSION };
  }
  throw new Error(`Unsupported webview message: ${JSON.stringify(value)}`);
}
