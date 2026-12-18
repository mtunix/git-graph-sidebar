/** Messages between the webview and the graph session. Bump the version on any breaking change. */
export const PROTOCOL_VERSION = 3;

export interface CommitRow {
  readonly hash: string;
  readonly subject: string;
  readonly graph: RowGraph;
  /** In badge order. */
  readonly refs: readonly CommitRef[];
  readonly author: string;
  /** Epoch milliseconds. */
  readonly authorDate: number;
}

/** The built-in graph's summary row: outgoing directly above HEAD, incoming directly above the merge base with the upstream. */
export interface ChangesRow {
  readonly direction: ChangesDirection;
  /** Incoming: the upstream's name; outgoing: the current branch's. */
  readonly ref: string;
  readonly graph: RowGraph;
}

export type HistoryRow = CommitRow | ChangesRow;

/** Incoming: merge base to upstream; outgoing: merge base to the current branch. */
export type ChangesDirection = 'incoming' | 'outgoing';

export function isChangesDirection(value: unknown): value is ChangesDirection {
  return value === 'incoming' || value === 'outgoing';
}

/** The pinned row of the Comparison: its left commit against its right one or the working tree. */
export interface ComparisonRow {
  readonly left: string;
  /** Absent: the working tree. */
  readonly right?: string;
  readonly leftSubject: string;
  readonly rightSubject?: string;
}

/** What a file list belongs to: a commit, a changes row's range, or a Comparison. */
export type FilesOwner =
  | {
      readonly hash: string;
      /** A merge's parent the files are compared with, other than the first; absent: the first. */
      readonly parent?: string;
    }
  | { readonly direction: ChangesDirection }
  | Pick<ComparisonRow, 'left' | 'right'>;

/** `owner` as messages address it, without the rest of its row or message. */
export function filesOwner(owner: FilesOwner): FilesOwner {
  if ('direction' in owner) {
    return { direction: owner.direction };
  }
  if ('left' in owner) {
    return owner.right === undefined ? { left: owner.left } : { left: owner.left, right: owner.right };
  }
  return owner.parent === undefined ? { hash: owner.hash } : { hash: owner.hash, parent: owner.parent };
}

/** A branch or tag pointing at a commit. */
export interface CommitRef {
  /** Full ref name, e.g. `refs/remotes/origin/main`. */
  readonly id: string;
  /** As badges show it: `main`, `origin/main`, `v1`. */
  readonly name: string;
  /** `head`: the checked-out local branch. */
  readonly kind: 'head' | 'branch' | 'remote' | 'tag';
  /** Absent: uncoloured; rows badge only coloured refs. */
  readonly color?: GraphColor;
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

/** A file changed by a commit against its first or chosen parent, or across a changes row's range or a Comparison. */
export interface FileChange {
  readonly status: 'A' | 'M' | 'D' | 'R';
  /** Repository-relative, `/`-separated; the new path of a rename. */
  readonly path: string;
  /** Renames only. */
  readonly oldPath?: string;
  /** Absent for binary files and untracked ones. */
  readonly lines?: { readonly added: number; readonly removed: number };
}

/** Who wrote or committed a commit, and when. */
export interface Signature {
  readonly name: string;
  readonly email: string;
  /** Epoch milliseconds. */
  readonly date: number;
}

/** What a commit's hover card shows beyond its row. */
export interface CommitDetails {
  readonly author: Signature;
  /** Absent when name and email are the author's. */
  readonly committer?: Signature;
  /** Subject and body as written. */
  readonly message: string;
  /** Against the first parent; binary files add no lines. */
  readonly stats: { readonly files: number; readonly added: number; readonly removed: number };
}

/** Webview → host: the webview is mounted and needs the current state. */
export interface ReadyMessage {
  readonly type: 'ready';
  readonly protocolVersion: number;
}

/** Webview → host: load the page of history below the loaded rows. */
export interface LoadNextPageMessage {
  readonly type: 'loadNextPage';
}

/** Webview → host: needs the changed files of a commit or changes row. */
export type ExpandCommitMessage = { readonly type: 'expandCommit' } & FilesOwner;

/** Webview → host: open the diff of one file of a commit or changes row; `preview` reuses the preview tab. */
export type OpenDiffMessage = {
  readonly type: 'openDiff';
  readonly path: string;
  readonly preview: boolean;
} & FilesOwner;

/** What the graph draws: Auto (current branch, its upstream and base), All, or full ref names like `refs/heads/main`. */
export type RefFilter = 'auto' | 'all' | readonly string[];

/** Webview or ref filter picker → host: redraw the graph for `filter`. */
export interface SetRefFilterMessage {
  readonly type: 'setRefFilter';
  readonly filter: RefFilter;
}

/** Webview → host: needs the hover details of a commit. */
export interface LoadCommitDetailsMessage {
  readonly type: 'loadCommitDetails';
  readonly hash: string;
}

/** Webview → host: put a commit's full hash on the clipboard. */
export interface CopyHashMessage {
  readonly type: 'copyHash';
  readonly hash: string;
}

/** Webview → host: F7 on a row; review the commit or changes row from `path`, or from its first file. */
export type StartReviewMessage = {
  readonly type: 'startReview';
  readonly path?: string;
} & FilesOwner;

/** Webview → extension glue, not the session: whether the view's tree holds keyboard focus; VS Code tracks none inside webviews. */
export interface TreeFocusMessage {
  readonly type: 'treeFocus';
  readonly focused: boolean;
}

export function isTreeFocusMessage(value: unknown): value is TreeFocusMessage {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'treeFocus' && 'focused' in value && typeof value.focused === 'boolean';
}

/** Webview → host: put a commit's full message on the clipboard. */
export interface CopyMessageMessage {
  readonly type: 'copyMessage';
  readonly hash: string;
}

/** Webview → host: open one file of a commit as of the commit (a range: as of its tip), or its working-tree copy. */
export type OpenFileMessage = {
  readonly type: 'openFile';
  readonly path: string;
  readonly at: 'revision' | 'workingTree';
} & FilesOwner;

/** Webview → host: show the working-tree copy of one file of a commit or changes row in the Explorer. */
export type RevealFileMessage = {
  readonly type: 'revealFile';
  readonly path: string;
} & FilesOwner;

/** Webview → host: put the repository-relative path of one file of a commit or changes row on the clipboard. */
export type CopyPathMessage = {
  readonly type: 'copyPath';
  readonly path: string;
} & FilesOwner;

/** Webview → host: open a commit's page on the web UI of the repository's linked remote. */
export interface OpenCommitOnRemoteMessage {
  readonly type: 'openCommitOnRemote';
  readonly hash: string;
}

/** The search box: its text and toggles. */
export interface SearchInput {
  readonly text: string;
  readonly matchCase: boolean;
  readonly regex: boolean;
  /** Search every branch, not only the refs the ref filter draws. */
  readonly allBranches: boolean;
}

/** Webview → host: replaces the running search; text without terms only cancels it. */
export interface SearchMessage extends SearchInput {
  readonly type: 'search';
  /** Echoed in every `searchResults` and `searchGraph` of this search. */
  readonly id: number;
  /** Filter mode: once the search ends, lay the matches out as a graph of their own (`searchGraph`). */
  readonly graph: boolean;
}

/** Webview → host: Enter / Shift+Enter in Highlight mode; reveals the match of search `id` after or before `from` in
 * graph order, from the top without `from`, wrapping around. */
export interface JumpToMatchMessage {
  readonly type: 'jumpToMatch';
  readonly id: number;
  readonly direction: 'next' | 'previous';
  readonly from?: string;
}

/** Webview → host: Show in Graph on a Filter-mode result; reveals the commit in the graph. */
export interface ShowInGraphMessage {
  readonly type: 'showInGraph';
  readonly hash: string;
}

/** Webview → host: Retry on a `gitError`; reads again what failed. */
export interface RetryMessage {
  readonly type: 'retry';
}

/** Row menu → host: marks a commit to compare with the next one picked; `compareWithSelected` compares them,
 * `compareWithWorkingTree` compares the commit alone with the working tree. */
export interface CompareMessage {
  readonly type: 'selectForCompare' | 'compareWithSelected' | 'compareWithWorkingTree';
  readonly hash: string;
}

/** Webview → host: the Comparison row's close button. */
export interface CloseComparisonMessage {
  readonly type: 'closeComparison';
}

export type WebviewMessage =
  | ReadyMessage
  | LoadNextPageMessage
  | RetryMessage
  | ExpandCommitMessage
  | OpenDiffMessage
  | SetRefFilterMessage
  | LoadCommitDetailsMessage
  | CopyHashMessage
  | StartReviewMessage
  | CopyMessageMessage
  | OpenFileMessage
  | RevealFileMessage
  | CopyPathMessage
  | OpenCommitOnRemoteMessage
  | SearchMessage
  | JumpToMatchMessage
  | ShowInGraphMessage
  | CompareMessage
  | CloseComparisonMessage;

/** Host → webview: replaces all rows. */
export interface RowsMessage {
  readonly type: 'rows';
  readonly rows: readonly HistoryRow[];
}

/** Host → webview: the next page of history, below the loaded rows; empty once history ends. */
export interface AppendRowsMessage {
  readonly type: 'appendRows';
  readonly rows: readonly HistoryRow[];
}

/** Host → webview: a commit's or changes row's changed files, in the order the view lists them. */
export type CommitFilesMessage = {
  readonly type: 'commitFiles';
  readonly files: readonly FileChange[];
  /** A merge's parents, first parent first; absent for other commits and ranges. */
  readonly parents?: readonly string[];
} & FilesOwner;

/** Host → webview: the hover details of a commit. */
export interface CommitDetailsMessage {
  readonly type: 'commitDetails';
  readonly hash: string;
  readonly details: CommitDetails;
}

/** How an expanded commit lists its files: flat paths, or nested under folders. */
export type FileLayout = 'list' | 'tree';

export function isFileLayout(value: unknown): value is FileLayout {
  return value === 'list' || value === 'tree';
}

/** The user's last toggle; until one, `scm.defaultViewMode`. */
export function fileLayoutOf(stored: unknown, defaultViewMode: unknown): FileLayout {
  return isFileLayout(stored) ? stored : defaultViewMode === 'tree' ? 'tree' : 'list';
}

/** `scm.graph.badges`: `filter` shows no badges for refs without a graph colour. */
export type BadgeMode = 'all' | 'filter';

/** `filter`, VS Code's default, for anything but `all`. */
export function badgeModeOf(setting: unknown): BadgeMode {
  return setting === 'all' ? 'all' : 'filter';
}

/** Host → webview: the settings the webview renders by; sent on `ready` and on every change. */
export interface SettingsMessage {
  readonly type: 'settings';
  readonly showAuthorAndDate: boolean;
  readonly fileLayout: FileLayout;
  readonly badges: BadgeMode;
  /** `scm.compactFolders`: tree layout merges a chain of single-child folders into one row. */
  readonly compactFolders: boolean;
}

/** Host → webview: the file the review shows; absent when no review is open in this repository. */
export interface ReviewFileMessage {
  readonly type: 'reviewFile';
  readonly file?: { readonly path: string } & FilesOwner;
}

/** Why the view shows no repository: none is open, or there is no git binary. */
export type NoRepositoryReason = 'noRepository' | 'gitNotFound';

/** Why the view shows no history: no repository, no commits to draw, or git failed reading them. */
export type EmptyState =
  | { readonly reason: NoRepositoryReason | 'noCommits' }
  | { readonly reason: 'gitFailed'; readonly message: string };

/** Host → webview: replaces the rows until the next `rows`. */
export type EmptyStateMessage = { readonly type: 'emptyState' } & EmptyState;

/** Host → webview: git failed with rows shown, which stay; absent `error` once a read succeeds. */
export interface GitErrorMessage {
  readonly type: 'gitError';
  /** `nextPage`: reading the page below the loaded rows failed; otherwise the ref check or a reload did. */
  readonly error?: { readonly message: string; readonly nextPage: boolean };
}

/** Host → webview: whether commits have a page on the linked remote's web UI; sent when that changes, `false` until then. */
export interface CommitLinksMessage {
  readonly type: 'commitLinks';
  readonly available: boolean;
}

/** A search result as the search streams it: a flat row without lanes. */
export type SearchResultRow = Omit<CommitRow, 'graph'>;

/** Why a search failed: git's own message, a prefix given twice that git takes once, a regular expression that took too
 * long to match, or an invalid one by the engine's reason, without the pattern. */
export type SearchError =
  | { readonly message: string }
  | { readonly repeatedPrefix: string }
  | { readonly regexTooSlow: true }
  | { readonly invalidRegex: string };

/** Host → webview: matches found since the previous `searchResults` of the same search, newest first. */
export interface SearchResultsMessage {
  readonly type: 'searchResults';
  readonly id: number;
  readonly rows: readonly SearchResultRow[];
  readonly done: boolean;
  readonly error?: SearchError;
  /** The search runs over the ref filter's refs, and some ref is outside them. */
  readonly canSearchAllBranches: boolean;
}

/** Host → webview: a finished search's matches replacing its rows, each linked to its nearest matching ancestors. */
export interface SearchGraphMessage {
  readonly type: 'searchGraph';
  readonly id: number;
  readonly rows: readonly CommitRow[];
}

/** Host → webview: the workspace's earlier search queries, newest first; sent on `ready` and on every change. */
export interface SearchHistoryMessage {
  readonly type: 'searchHistory';
  readonly entries: readonly string[];
}

/** Host → webview: Show Hover was pressed; the view holding focus opens the card of its focused commit. */
export interface ShowHoverMessage {
  readonly type: 'showHover';
}

/** Host → webview: scroll to a commit; its row was posted before. */
export interface RevealCommitMessage {
  readonly type: 'revealCommit';
  readonly hash: string;
  /** A file of the commit to expand to and mark. */
  readonly path?: string;
}

/** Host → webview: the commit marked by Select for Compare; absent once compared or cleared. */
export interface CompareSelectionMessage {
  readonly type: 'compareSelection';
  readonly hash?: string;
}

/** Host → webview: the Comparison row, replacing the shown one; absent once closed. */
export interface ComparisonMessage {
  readonly type: 'comparison';
  readonly row?: ComparisonRow;
}

/** Host → webview: a command's search; replaces the search box's text and runs it in Filter mode, as if typed. */
export interface ShowSearchMessage {
  readonly type: 'showSearch';
  readonly text: string;
  /** Turns Search all branches on; absent keeps the toggle. */
  readonly allBranches?: true;
}

export type HostMessage =
  | RowsMessage
  | AppendRowsMessage
  | CommitFilesMessage
  | CommitDetailsMessage
  | SettingsMessage
  | ReviewFileMessage
  | CommitLinksMessage
  | SearchResultsMessage
  | SearchGraphMessage
  | SearchHistoryMessage
  | EmptyStateMessage
  | GitErrorMessage
  | ShowHoverMessage
  | RevealCommitMessage
  | ShowSearchMessage
  | CompareSelectionMessage
  | ComparisonMessage;

const HOST_MESSAGE_TYPES: Readonly<Record<HostMessage['type'], true>> = {
  rows: true,
  appendRows: true,
  commitFiles: true,
  commitDetails: true,
  settings: true,
  reviewFile: true,
  commitLinks: true,
  searchResults: true,
  searchGraph: true,
  searchHistory: true,
  emptyState: true,
  gitError: true,
  showHover: true,
  revealCommit: true,
  showSearch: true,
  compareSelection: true,
  comparison: true,
};

/** Type only: the extension host is the webview's only sender. */
export function isHostMessage(value: unknown): value is HostMessage {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string' && Object.hasOwn(HOST_MESSAGE_TYPES, value.type);
}

/** A row's `data-vscode-context`. VS Code hands it, plus the view id as `webview`, to the commands of the `webview/context`
 * menu items whose `when` names its `webviewSection`. */
export type RowMenuContext =
  /** `openOnRemote`, `compareWithSelected`: the `when` of Open Commit on Remote, of Compare with Selected. */
  | { readonly webviewSection: 'commit'; readonly hash: string; readonly openOnRemote?: true; readonly compareWithSelected?: true }
  | ({ readonly webviewSection: 'file'; readonly path: string } & FilesOwner);

/** The argument VS Code passes a row menu's command; type only, the session validates hash and path. */
export function parseRowMenuCommand(context: unknown): { readonly webview: string; readonly row: RowMenuContext } | undefined {
  if (typeof context !== 'object' || context === null || !('webview' in context) || typeof context.webview !== 'string' || !('webviewSection' in context)) {
    return undefined;
  }
  const { webview } = context;
  if (context.webviewSection === 'commit' && 'hash' in context && typeof context.hash === 'string') {
    return { webview, row: { webviewSection: 'commit', hash: context.hash } };
  }
  const owner = filesOwnerOf(context, (hash: unknown): hash is string => typeof hash === 'string');
  if (context.webviewSection === 'file' && owner !== undefined && 'path' in context && typeof context.path === 'string') {
    return { webview, row: { webviewSection: 'file', ...owner, path: context.path } };
  }
  return undefined;
}

/** The hash and parent, the direction, or the left and right commits of `value`. */
function filesOwnerOf(value: object, isHash: (hash: unknown) => hash is string): FilesOwner | undefined {
  if ('left' in value) {
    if (!isHash(value.left)) {
      return undefined;
    }
    if (!('right' in value)) {
      return { left: value.left };
    }
    return isHash(value.right) ? { left: value.left, right: value.right } : undefined;
  }
  if ('hash' in value) {
    if (!isHash(value.hash)) {
      return undefined;
    }
    if (!('parent' in value)) {
      return { hash: value.hash };
    }
    return isHash(value.parent) ? { hash: value.hash, parent: value.parent } : undefined;
  }
  if ('direction' in value && isChangesDirection(value.direction)) {
    return { direction: value.direction };
  }
  return undefined;
}

/** UI strings the host localises with `vscode.l10n` and embeds in the webview's HTML; `{0}`… are filled in the webview. */
export const WEBVIEW_STRING_KEYS = [
  'copyHash',
  'committer',
  'oneFileChanged',
  'filesChanged',
  'incomingChanges',
  'outgoingChanges',
  'added',
  'modified',
  'deleted',
  'renamedFrom',
  'graphLabel',
  'searchCommits',
  'clearSearch',
  'matchCase',
  'useRegularExpression',
  'searching',
  'noResults',
  'oneResult',
  'results',
  'noRepository',
  'gitNotFound',
  'noCommits',
  'gitFailed',
  'retry',
  'repeatedSearchPrefix',
  'regexTooSlow',
  'invalidRegex',
  'searchAllBranches',
  'filterResults',
  'showInGraph',
  'compareWithParent',
  'parentOption',
  'comparison',
  'workingTree',
  'closeComparison',
  'selectedForCompare',
] as const;
export type WebviewStrings = Readonly<Record<(typeof WEBVIEW_STRING_KEYS)[number], string>>;

export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** Full SHA-1 or SHA-256 object name; anything else could reach git as an option. */
export function isObjectName(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
}

const HASH_ONLY_TYPES = [
  'loadCommitDetails',
  'copyHash',
  'copyMessage',
  'openCommitOnRemote',
  'showInGraph',
  'selectForCompare',
  'compareWithSelected',
  'compareWithWorkingTree',
] as const;

/** A message type that carries only a commit's hash. */
function isHashOnlyType(type: unknown): type is (typeof HASH_ONLY_TYPES)[number] {
  return HASH_ONLY_TYPES.some((hashOnly) => hashOnly === type);
}

export function parseWebviewMessage(value: unknown): WebviewMessage {
  if (typeof value === 'object' && value !== null && 'type' in value) {
    if (value.type === 'ready' && 'protocolVersion' in value && value.protocolVersion === PROTOCOL_VERSION) {
      return { type: 'ready', protocolVersion: PROTOCOL_VERSION };
    }
    if (value.type === 'loadNextPage' || value.type === 'retry' || value.type === 'closeComparison') {
      return { type: value.type };
    }
    if (isHashOnlyType(value.type) && 'hash' in value && isObjectName(value.hash)) {
      return { type: value.type, hash: value.hash };
    }
    const owner = filesOwnerOf(value, isObjectName);
    if (value.type === 'expandCommit' && owner !== undefined) {
      return { type: 'expandCommit', ...owner };
    }
    if (owner !== undefined && 'path' in value && typeof value.path === 'string') {
      const { path } = value;
      if (value.type === 'openDiff' && 'preview' in value && typeof value.preview === 'boolean') {
        return { type: 'openDiff', ...owner, path, preview: value.preview };
      }
      if (value.type === 'openFile' && 'at' in value && (value.at === 'revision' || value.at === 'workingTree')) {
        return { type: 'openFile', ...owner, path, at: value.at };
      }
      if (value.type === 'revealFile') {
        return { type: 'revealFile', ...owner, path };
      }
      if (value.type === 'copyPath') {
        return { type: 'copyPath', ...owner, path };
      }
    }
    if (value.type === 'setRefFilter' && 'filter' in value && isRefFilter(value.filter)) {
      return { type: 'setRefFilter', filter: value.filter };
    }
    if (value.type === 'startReview' && owner !== undefined) {
      if (!('path' in value)) {
        return { type: 'startReview', ...owner };
      }
      if (typeof value.path === 'string') {
        return { type: 'startReview', ...owner, path: value.path };
      }
    }
    if (
      value.type === 'jumpToMatch' &&
      'id' in value &&
      typeof value.id === 'number' &&
      'direction' in value &&
      (value.direction === 'next' || value.direction === 'previous')
    ) {
      if (!('from' in value)) {
        return { type: 'jumpToMatch', id: value.id, direction: value.direction };
      }
      if (isObjectName(value.from)) {
        return { type: 'jumpToMatch', id: value.id, direction: value.direction, from: value.from };
      }
    }
    if (value.type === 'search' && 'id' in value && typeof value.id === 'number' && 'graph' in value && typeof value.graph === 'boolean' && isSearchInput(value)) {
      const { id, text, matchCase, regex, allBranches, graph } = value;
      return { type: 'search', id, text, matchCase, regex, allBranches, graph };
    }
  }
  throw new Error(`Unsupported webview message: ${JSON.stringify(value)}`);
}

export function isRefFilter(value: unknown): value is RefFilter {
  return value === 'auto' || value === 'all' || (Array.isArray(value) && value.every((ref) => typeof ref === 'string'));
}

export function isSearchInput(value: unknown): value is SearchInput {
  return (
    typeof value === 'object' &&
    value !== null &&
    'text' in value &&
    typeof value.text === 'string' &&
    'matchCase' in value &&
    typeof value.matchCase === 'boolean' &&
    'regex' in value &&
    typeof value.regex === 'boolean' &&
    'allBranches' in value &&
    typeof value.allBranches === 'boolean'
  );
}
