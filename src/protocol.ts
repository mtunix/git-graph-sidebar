/** Messages between the webview and the graph session. Bump the version on any breaking change. */
export const PROTOCOL_VERSION = 1;

export interface CommitRow {
  readonly hash: string;
  readonly subject: string;
  readonly graph: RowGraph;
}

/** The built-in graph's lane palette, then its ref colours; the webview maps each to its `scmGraph.*` theme colour. */
export const GraphColor = {
  foreground1: 0,
  foreground2: 1,
  foreground3: 2,
  foreground4: 3,
  foreground5: 4,
  historyItemRef: 5,
  historyItemRemoteRef: 6,
  historyItemBaseRef: 7,
} as const;
export type GraphColor = (typeof GraphColor)[keyof typeof GraphColor];

/** One SVG path of a row's lane graphic. Lanes are column indices; the node sits in column `RowGraph.node`. */
export type GraphCurve =
  /** A lane passing the row: straight down, or shifting left from column `from` to `to`. */
  | { readonly kind: 'lane'; readonly from: number; readonly to: number; readonly color: GraphColor }
  /** Another lane ending in this commit, curving into the node. */
  | { readonly kind: 'merge'; readonly from: number; readonly color: GraphColor }
  /** From the node into the lane of a second or later parent. */
  | { readonly kind: 'branch'; readonly to: number; readonly color: GraphColor }
  /** The node's own lane, top to node. */
  | { readonly kind: 'intoNode'; readonly color: GraphColor }
  /** The node's own lane, node to bottom. */
  | { readonly kind: 'outOfNode'; readonly color: GraphColor };

export type GraphNodeKind = 'HEAD' | 'node' | 'merge' | 'incoming-changes' | 'outgoing-changes';

/** A row's slice of the commit graph, in the built-in Source Control Graph's drawing order. */
export interface RowGraph {
  readonly inputLanes: readonly GraphColor[];
  /** Lanes leaving the row at the bottom; rows below the commit that are not commits continue these. */
  readonly outputLanes: readonly GraphColor[];
  readonly node: number;
  readonly nodeColor: GraphColor;
  readonly nodeKind: GraphNodeKind;
  readonly curves: readonly GraphCurve[];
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
