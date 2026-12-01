import type { CSSProperties, JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  PROTOCOL_VERSION,
  type ChangesRow,
  type CommitDetails,
  type CommitRow,
  type EmptyState,
  type FileChange,
  type FileLayout,
  type HistoryRow,
  type HostMessage,
  type ReviewFileMessage,
  type RowMenuContext,
  type SearchInput,
} from '../protocol';
import { CommitHover, useHover } from './CommitHover';
import { Graph, LanePlaceholder, SWIMLANE_HEIGHT } from './Graph';
import { formatRelativeDate, strings } from './l10n';
import { RowRefBadges } from './RefBadges';
import { flattenResults, flattenRows, rowKey, type ListedCommit, type ViewRow } from './rows';
import { SearchBox } from './SearchBox';
import { narrowWhenCleared } from './searchInput';
import { appendSearchResults, type SearchResults } from './searchResults';
import { VirtualList } from './VirtualList';
import type { SearchMode, VsCodeApi, WebviewState } from './vscodeApi';

const SEARCH_DEBOUNCE_MS = 300;

export function App({ vscode }: { readonly vscode: VsCodeApi }): JSX.Element {
  // Undefined until the first page: the graph mounts with rows, so it can't ask for a page before `ready`.
  const [commits, setCommits] = useState<readonly HistoryRow[]>();
  const [emptyState, setEmptyState] = useState<EmptyState>();
  const [historyEnded, setHistoryEnded] = useState(false);
  const [files, setFiles] = useState<ReadonlyMap<string, readonly FileChange[]>>(new Map());
  const state = useRef<WebviewState>(
    vscode.getState() ?? { scrollTop: 0, expanded: [], search: { text: '', matchCase: false, regex: false, allBranches: false } },
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(state.current.expanded));
  const requested = useRef(new Set<string>());
  const [search, setSearch] = useState<SearchInput>(state.current.search);
  const [results, setResults] = useState<SearchResults>({ id: 0, rows: [], done: true, error: undefined, canSearchAllBranches: false });
  const [searchHistory, setSearchHistory] = useState<readonly string[]>([]);
  /** Counts the `rows` after the first: each is a new history (ref filter, reload), which the search runs over again. */
  const [historyVersion, setHistoryVersion] = useState(0);
  const rowsArrived = useRef(false);
  const lastSearchId = useRef(0);
  /** Sends the search the debounce holds back; absent once sent. */
  const flushSearch = useRef<() => void>(undefined);
  const searching = search.text.trim() !== '';
  const [searchMode, setSearchMode] = useState<SearchMode>(state.current.searchMode ?? 'filter');
  const filtering = searching && searchMode === 'filter';
  // The commit the host last revealed, the current match; each reveal is a new object, which scrolls the graph to it.
  const [revealed, setRevealed] = useState<{ readonly key: string }>();
  const [details, setDetails] = useState<ReadonlyMap<string, CommitDetails>>(new Map());
  const [showAuthorAndDate, setShowAuthorAndDate] = useState(false);
  const [fileLayout, setFileLayout] = useState<FileLayout>('list');
  const hover = useHover();
  const [reviewFile, setReviewFile] = useState<ReviewFileMessage['file']>();
  const [commitLinks, setCommitLinks] = useState(false);

  const saveState = useCallback(
    (patch: Partial<WebviewState>): void => {
      state.current = { ...state.current, ...patch };
      vscode.setState(state.current);
    },
    [vscode],
  );

  useEffect(() => {
    // Only the extension host posts to the webview, and it sends HostMessage.
    const onMessage = ({ data: message }: MessageEvent<HostMessage>): void => {
      switch (message.type) {
        case 'rows':
          if (rowsArrived.current) {
            setHistoryVersion((version) => version + 1);
          }
          rowsArrived.current = true;
          setCommits(message.rows);
          setHistoryEnded(false);
          setEmptyState(undefined);
          break;
        case 'appendRows':
          if (message.rows.length === 0) {
            setHistoryEnded(true);
          } else {
            setCommits((loaded) => loaded?.concat(message.rows));
          }
          break;
        case 'emptyState':
          setEmptyState(message);
          break;
        case 'commitFiles':
          setFiles((current) => new Map(current).set(message.hash, message.files));
          break;
        case 'commitDetails':
          setDetails((current) => new Map(current).set(message.hash, message.details));
          break;
        case 'settings':
          setShowAuthorAndDate(message.showAuthorAndDate);
          setFileLayout(message.fileLayout);
          break;
        case 'reviewFile':
          setReviewFile(message.file);
          break;
        case 'commitLinks':
          setCommitLinks(message.available);
          break;
        case 'searchResults':
          setResults((current) => appendSearchResults(current, message));
          break;
        case 'searchHistory':
          setSearchHistory(message.entries);
          break;
        case 'revealCommit':
          setRevealed({ key: message.hash });
          break;
      }
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [vscode]);

  // A restored search runs at once; typing waits for a pause. Text without terms still goes out: it cancels the search.
  const restoredSearch = useRef(true);
  useEffect(() => {
    const id = ++lastSearchId.current;
    setResults({ id, rows: [], done: !searching, error: undefined, canSearchAllBranches: false });
    const send = (): void => {
      flushSearch.current = undefined;
      vscode.postMessage({ type: 'search', id, ...search });
    };
    if (restoredSearch.current) {
      restoredSearch.current = false;
      if (searching) {
        send();
      }
      return undefined;
    }
    const timer = setTimeout(send, SEARCH_DEBOUNCE_MS);
    flushSearch.current = () => {
      clearTimeout(timer);
      send();
    };
    return () => {
      clearTimeout(timer);
      flushSearch.current = undefined;
    };
  }, [vscode, search, searching, historyVersion]);

  // Only listed commits ask for files, so restored hashes that left the history cost nothing.
  useEffect(() => {
    for (const row of [...(commits ?? []), ...results.rows]) {
      if ('hash' in row && expanded.has(row.hash) && !requested.current.has(row.hash)) {
        requested.current.add(row.hash);
        vscode.postMessage({ type: 'expandCommit', hash: row.hash });
      }
    }
  }, [vscode, commits, results.rows, expanded]);

  const hovered = hover.target?.commit.hash;
  // Asks again on each hover until details arrive: a failed load posts no reply.
  useEffect(() => {
    if (hovered !== undefined && !details.has(hovered)) {
      vscode.postMessage({ type: 'loadCommitDetails', hash: hovered });
    }
  }, [vscode, hovered, details]);
  const hoveredDetails = hovered === undefined ? undefined : details.get(hovered);

  const toggle = (hash: string): void => {
    const next = new Set(expanded);
    if (!next.delete(hash)) {
      next.add(hash);
    }
    setExpanded(next);
    saveState({ expanded: [...next] });
  };

  const openDiff = (hash: string, path: string, preview: boolean): void => {
    vscode.postMessage({ type: 'openDiff', hash, path, preview });
  };

  // Rows take focus on click only (tabIndex -1) until #18's keyboard navigation.
  const startReviewOnF7 = (hash: string, path?: string): ((event: KeyboardEvent) => void) => (event) => {
    if (event.key !== 'F7' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (path !== undefined) {
      vscode.postMessage({ type: 'startReview', hash, path });
      return;
    }
    // The review's file is marked in the commit's file list.
    if (!expanded.has(hash)) {
      toggle(hash);
    }
    vscode.postMessage({ type: 'startReview', hash });
  };

  const changeSearch = (input: SearchInput): void => {
    hover.hide();
    const next = narrowWhenCleared(input);
    setSearch(next);
    saveState({ search: next });
  };

  // Anywhere in the view: in the search box, or on a result being reviewed.
  const clearSearchOnEscape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && search.text !== '') {
      changeSearch({ ...search, text: '' });
    }
  };

  const changeSearchMode = (mode: SearchMode): void => {
    hover.hide();
    setSearchMode(mode);
    saveState({ searchMode: mode });
  };

  const showInGraph = (hash: string): void => {
    changeSearchMode('highlight');
    vscode.postMessage({ type: 'showInGraph', hash });
  };

  // Enter / Shift+Enter in the search box: the match after or before the current one.
  const jumpToMatchOnEnter = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !searching || filtering) {
      return;
    }
    event.preventDefault();
    flushSearch.current?.();
    vscode.postMessage({
      type: 'jumpToMatch',
      id: lastSearchId.current,
      direction: event.shiftKey ? 'previous' : 'next',
      ...(revealed === undefined ? {} : { from: revealed.key }),
    });
  };

  const loadNextPage = useCallback(() => {
    vscode.postMessage({ type: 'loadNextPage' });
  }, [vscode]);
  const saveScrollTop = useCallback(
    (scrollTop: number) => {
      saveState({ scrollTop });
    },
    [saveState],
  );
  // VirtualList asks for the next page once per rows identity.
  const rows = useMemo(() => flattenRows(commits ?? [], expanded, files, fileLayout), [commits, expanded, files, fileLayout]);
  const matches = useMemo(
    () => new Set(searching && !filtering ? results.rows.map((row) => row.hash) : []),
    [searching, filtering, results.rows],
  );
  const matchClass = (hash: string): string => (matches.has(hash) ? (hash === revealed?.key ? ' match current-match' : ' match') : '');
  const resultRows = useMemo(() => flattenResults(results.rows, expanded, files, fileLayout), [results.rows, expanded, files, fileLayout]);

  const renderRow = (row: ViewRow<ListedCommit>): JSX.Element =>
    row.kind === 'changes' ? (
      <ChangesItem row={row.changes} />
    ) : row.kind === 'folder' ? (
      <li class="row folder" title={row.path}>
        <FileLanes commit={row.commit} />
        <span class="name" style={indent(row.depth)}>
          {row.name}
        </span>
      </li>
    ) : row.kind === 'commit' ? (
      <li
        class={(expanded.has(row.commit.hash) ? 'row expanded' : 'row') + matchClass(row.commit.hash)}
        tabIndex={-1}
        data-vscode-context={menuContext({ webviewSection: 'commit', hash: row.commit.hash, ...(commitLinks ? { openOnRemote: true } : {}) })}
        onClick={() => {
          toggle(row.commit.hash);
        }}
        onContextMenu={hover.hide}
        onKeyDown={startReviewOnF7(row.commit.hash)}
        onMouseEnter={(event) => {
          hover.enterRow(row.commit, event.currentTarget);
        }}
        onMouseLeave={hover.leave}
      >
        {'graph' in row.commit && <Graph graph={row.commit.graph} />}
        <span class="subject">{row.commit.subject}</span>
        {'refs' in row.commit && <RowRefBadges refs={row.commit.refs} />}
        {showAuthorAndDate && <AuthorAndDate commit={row.commit} />}
        {!('graph' in row.commit) && (
          <button
            type="button"
            class="row-action"
            title={strings.showInGraph}
            aria-label={strings.showInGraph}
            onClick={(event) => {
              // Not a click on the row, which expands it.
              event.stopPropagation();
              showInGraph(row.commit.hash);
            }}
          >
            <span class="codicon codicon-target" />
          </button>
        )}
      </li>
    ) : (
      <FileRow
        commit={row.commit}
        file={row.file}
        depth={row.depth}
        current={reviewFile?.hash === row.commit.hash && reviewFile.path === row.file.path}
        onOpen={(preview) => {
          openDiff(row.commit.hash, row.file.path, preview);
        }}
        onKeyDown={startReviewOnF7(row.commit.hash, row.file.path)}
      />
    );

  if (emptyState !== undefined) {
    return (
      <div class="empty-state">
        <p>{strings[emptyState.reason]}</p>
        {emptyState.reason === 'gitFailed' && <p class="detail">{emptyState.message}</p>}
      </div>
    );
  }

  return (
    <div class="app" onKeyDown={clearSearchOnEscape}>
      <SearchBox
        input={search}
        results={searching ? results : undefined}
        history={searchHistory}
        mode={searchMode}
        onModeChange={changeSearchMode}
        onKeyDown={jumpToMatchOnEnter}
        onInput={changeSearch}
      />
      {filtering ? (
        <VirtualList
          key="results"
          items={resultRows}
          rowHeight={SWIMLANE_HEIGHT}
          itemKey={rowKey}
          renderItem={renderRow}
          onNearEnd={undefined}
          restoreScrollTop={undefined}
          onScroll={hover.hide}
        />
      ) : commits === undefined ? undefined : (
        <VirtualList
          key="graph"
          items={rows}
          rowHeight={SWIMLANE_HEIGHT}
          itemKey={rowKey}
          renderItem={renderRow}
          onNearEnd={historyEnded ? undefined : loadNextPage}
          // Read at mount: the graph remounts where it was before the search.
          restoreScrollTop={state.current.scrollTop}
          reveal={revealed}
          onScroll={(scrollTop) => {
            hover.hide();
            saveScrollTop(scrollTop);
          }}
        />
      )}
      {hover.target !== undefined && hoveredDetails !== undefined && (
        <CommitHover
          key={hover.target.commit.hash}
          target={hover.target}
          details={hoveredDetails}
          onEnter={hover.enterCard}
          onLeave={hover.leave}
          onHide={hover.hide}
          onCopyHash={(hash) => {
            vscode.postMessage({ type: 'copyHash', hash });
          }}
        />
      )}
    </div>
  );
}

function AuthorAndDate({ commit }: { readonly commit: Pick<CommitRow, 'author' | 'authorDate'> }): JSX.Element {
  return (
    <>
      <span class="row-detail author">{commit.author}</span>
      <span class="row-detail">{formatRelativeDate(commit.authorDate)}</span>
    </>
  );
}

/** VS Code's Cut, Copy and Paste would act on no text in a row. */
function menuContext(context: RowMenuContext): string {
  return JSON.stringify({ ...context, preventDefaultContextMenuItems: true });
}

function ChangesItem({ row }: { readonly row: ChangesRow }): JSX.Element {
  return (
    <li class="row">
      <Graph graph={row.graph} />
      <span class="subject">
        {row.direction === 'incoming' ? strings.incomingChanges : strings.outgoingChanges}
        <span class="description">{row.ref}</span>
      </span>
    </li>
  );
}

function FileRow({
  commit,
  file,
  depth,
  current,
  onOpen,
  onKeyDown,
}: {
  readonly commit: ListedCommit;
  readonly file: FileChange;
  /** Tree layout only. */
  readonly depth: number | undefined;
  /** Shown in the review's diff. */
  readonly current: boolean;
  readonly onOpen: (preview: boolean) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}): JSX.Element {
  const slash = file.path.lastIndexOf('/');
  return (
    <li
      class={current ? 'row file current' : 'row file'}
      aria-current={current}
      tabIndex={-1}
      data-vscode-context={menuContext({ webviewSection: 'file', hash: commit.hash, path: file.path })}
      title={file.oldPath === undefined ? file.path : `${file.oldPath} → ${file.path}`}
      onClick={() => {
        onOpen(true);
      }}
      onDblClick={() => {
        onOpen(false);
      }}
      onKeyDown={onKeyDown}
    >
      <FileLanes commit={commit} />
      <span class="name" style={indent(depth ?? 0)}>
        {file.path.slice(slash + 1)}
      </span>
      {/* Empty in tree layout, where folder rows show the directory; it still pushes the status right. */}
      <span class="description">{depth === undefined ? file.path.slice(0, Math.max(slash, 0)) : ''}</span>
      <span class={`status status-${file.status}`}>{file.status}</span>
    </li>
  );
}

/** The commit's node lane continues to its first parent; the built-in graph draws it thick under an expanded commit. A search
 * result has no lanes: its files indent by one. */
function FileLanes({ commit }: { readonly commit: ListedCommit }): JSX.Element {
  if (!('graph' in commit)) {
    return <LanePlaceholder lanes={[]} />;
  }
  const { graph } = commit;
  return (
    <LanePlaceholder
      lanes={graph.outputLanes}
      {...(graph.curves.some((curve) => curve.kind === 'outOfNode') ? { highlight: graph.node } : {})}
    />
  );
}

/** The SCM tree's default `workbench.tree.indent`. */
function indent(depth: number): CSSProperties {
  return { paddingLeft: `${String(depth * 8)}px` };
}
