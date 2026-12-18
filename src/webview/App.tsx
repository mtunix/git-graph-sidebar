import type { CSSProperties, HTMLAttributes, JSX, LiHTMLAttributes, RefObject } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  isHostMessage,
  PROTOCOL_VERSION,
  type BadgeMode,
  type ChangesRow,
  type CommitDetails,
  type CommitRow,
  type ComparisonRow,
  type EmptyState,
  type FileChange,
  type FileLayout,
  type FilesOwner,
  type GitErrorMessage,
  type HistoryRow,
  type RevealCommitMessage,
  type ReviewFileMessage,
  type RowMenuContext,
  type SearchInput,
  type ShowSearchMessage,
} from '../protocol';
import { CommitHover, useHover } from './CommitHover';
import { Graph, LanePlaceholder, SWIMLANE_HEIGHT } from './Graph';
import { formatRelativeDate, strings } from './l10n';
import { RowRefBadges } from './RefBadges';
import { changesTitle, comparisonSides, comparisonTitle, parentLabels, rowLabel } from './rowLabel';
import {
  comparedOwner,
  filesKey,
  flattenComparison,
  flattenResults,
  flattenRows,
  listedFiles,
  ownerKey,
  rowKey,
  rowLevel,
  type FilesRow,
  type ListedCommit,
  type ViewRow,
} from './rows';
import { SearchBox } from './SearchBox';
import { narrowWhenCleared, scrollAcrossSearch, searchedInput, type SearchMode } from './searchInput';
import { appendSearchResults, layOutSearchResults, type SearchResults } from './searchResults';
import { hasModifier, treeKeyAction } from './treeKeys';
import { VirtualList, virtualRowId, type RowReveal } from './VirtualList';
import type { VsCodeApi, WebviewState } from './vscodeApi';

const SEARCH_DEBOUNCE_MS = 300;

/** One of the view's trees: the graph or Filter's results, or the Comparison row above them. */
interface TreeModel {
  readonly rows: readonly ViewRow<ListedCommit>[];
  readonly focusedIndex: number;
  readonly setFocusedKey: (key: string | undefined) => void;
  readonly setReveal: (reveal: RowReveal) => void;
  readonly element: RefObject<HTMLUListElement | null>;
  readonly label: string;
  /** Top-level rows; -1 while more may load. */
  readonly listSize: number;
  /** Of `virtualRowId`. */
  readonly idPrefix: string;
}

export function App({ vscode }: { readonly vscode: VsCodeApi }): JSX.Element {
  // Undefined until the first page: the graph mounts with rows, so it can't ask for a page before `ready`.
  const [commits, setCommits] = useState<readonly HistoryRow[]>();
  const [emptyState, setEmptyState] = useState<EmptyState>();
  const [gitError, setGitError] = useState<GitErrorMessage['error']>();
  const [historyEnded, setHistoryEnded] = useState(false);
  const [files, setFiles] = useState<ReadonlyMap<string, readonly FileChange[]>>(new Map());
  const state = useRef<WebviewState>(
    vscode.getState() ?? { scrollTop: 0, expanded: [], search: { text: '', matchCase: false, regex: false, allBranches: false } },
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(state.current.expanded));
  const [chosenParents, setChosenParents] = useState<ReadonlyMap<string, string>>(() => new Map(state.current.chosenParents));
  // By hash, for the merges among the commits whose files arrived.
  const [mergeParents, setMergeParents] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const requested = useRef(new Set<string>());
  const [search, setSearch] = useState<SearchInput>(state.current.search);
  const [allBranchesText, setAllBranchesText] = useState(state.current.allBranchesText);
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
  // Read as a search is sent: a click can switch modes before the effect that schedules the search runs.
  const searchModeNow = useRef(searchMode);
  /** Whether the last search sent asked for its graph; Highlight needs none, so switching to it keeps the search. */
  const searchGraphed = useRef(false);
  /** Counts switches to Filter that search again for the graph. */
  const [graphRequests, setGraphRequests] = useState(0);
  const filtering = searching && searchMode === 'filter';
  // The commit the host last revealed: the current match.
  const [revealed, setRevealed] = useState<{ readonly key: string }>();
  // Each new object scrolls the shown list to its row.
  const [reveal, setReveal] = useState<RowReveal>();
  // A line's reveal until the graph replaces Filter's results: a list ignores the reveal it mounts with.
  const [pendingReveal, setPendingReveal] = useState<RowReveal>();
  // Each new object scrolls the mounted graph.
  const [graphScroll, setGraphScroll] = useState<{ readonly top: number }>();
  // One focused row for whichever list is shown: graph and results key commits alike.
  const [focusedKey, setFocusedKey] = useState<string>();
  // The message listener outlives renders; it calls the latest render's handlers.
  const showHoverRequests = useRef<() => void>(undefined);
  const showSearchRequests = useRef<(message: ShowSearchMessage) => void>(undefined);
  const revealRequests = useRef<(message: RevealCommitMessage) => void>(undefined);
  const [details, setDetails] = useState<ReadonlyMap<string, CommitDetails>>(new Map());
  const [showAuthorAndDate, setShowAuthorAndDate] = useState(false);
  const [fileLayout, setFileLayout] = useState<FileLayout>('list');
  const [compactFolders, setCompactFolders] = useState(true);
  const [badges, setBadges] = useState<BadgeMode>('filter');
  const hover = useHover();
  const graphElement = useRef<HTMLUListElement>(null);
  const comparisonElement = useRef<HTMLUListElement>(null);
  // The review's file or the revealed line's, whichever came last.
  const [markedFile, setMarkedFile] = useState<ReviewFileMessage['file']>();
  const [commitLinks, setCommitLinks] = useState(false);
  const [comparison, setComparison] = useState<ComparisonRow>();
  const [comparisonFocusedKey, setComparisonFocusedKey] = useState<string>();
  const [comparisonReveal, setComparisonReveal] = useState<RowReveal>();
  const [selectedForCompare, setSelectedForCompare] = useState<string>();

  const saveState = useCallback(
    (patch: Partial<WebviewState>): void => {
      state.current = { ...state.current, ...patch };
      vscode.setState(state.current);
    },
    [vscode],
  );

  const searched = useMemo(() => searchedInput(search, searchMode, allBranchesText), [search, searchMode, allBranchesText]);
  // A restored search runs at once; typing waits for a pause. Text without terms still goes out: it cancels the search.
  const restoredSearch = useRef(true);
  useEffect(() => {
    const id = ++lastSearchId.current;
    setResults({ id, rows: [], done: !searching, error: undefined, canSearchAllBranches: false });
    const send = (): void => {
      flushSearch.current = undefined;
      searchGraphed.current = searchModeNow.current === 'filter';
      vscode.postMessage({ type: 'search', id, ...searched, graph: searchGraphed.current });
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
  }, [vscode, searched, searching, historyVersion, graphRequests]);

  // After the restored search's effect: the host runs a command's reveal after `ready`, and a later search drops it.
  useEffect(() => {
    const onMessage = ({ data: message }: MessageEvent<unknown>): void => {
      if (!isHostMessage(message)) {
        return;
      }
      switch (message.type) {
        case 'rows':
          if (rowsArrived.current) {
            setHistoryVersion((version) => version + 1);
          }
          rowsArrived.current = true;
          // A range moves with its refs: expanded changes rows ask again.
          requested.current.delete('incoming');
          requested.current.delete('outgoing');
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
        case 'gitError':
          setGitError(message.error);
          break;
        case 'commitFiles': {
          setFiles((current) => new Map(current).set(filesKey(message), message.files));
          const { parents } = message;
          if ('hash' in message && parents !== undefined) {
            setMergeParents((current) => new Map(current).set(message.hash, parents));
          }
          break;
        }
        case 'commitDetails':
          setDetails((current) => new Map(current).set(message.hash, message.details));
          break;
        case 'settings':
          setShowAuthorAndDate(message.showAuthorAndDate);
          setFileLayout(message.fileLayout);
          setCompactFolders(message.compactFolders);
          setBadges(message.badges);
          break;
        case 'reviewFile':
          setMarkedFile(message.file);
          break;
        case 'commitLinks':
          setCommitLinks(message.available);
          break;
        case 'searchResults':
          setResults((current) => appendSearchResults(current, message));
          break;
        case 'searchGraph':
          setResults((current) => layOutSearchResults(current, message));
          break;
        case 'searchHistory':
          setSearchHistory(message.entries);
          break;
        case 'revealCommit':
          revealRequests.current?.(message);
          break;
        case 'showHover':
          showHoverRequests.current?.();
          break;
        case 'showSearch':
          showSearchRequests.current?.(message);
          break;
        case 'comparison':
          // Made again, a Comparison asks for its files anew: its working-tree side may have changed.
          if (message.row !== undefined) {
            requested.current.delete(filesKey(message.row));
          }
          setComparison(message.row);
          break;
        case 'compareSelection':
          setSelectedForCompare(message.hash);
          break;
      }
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [vscode]);

  // Only listed rows ask for files, so restored hashes that left the history cost nothing.
  useEffect(() => {
    for (const row of [...(commits ?? []), ...results.rows, ...(comparison === undefined ? [] : [comparison])]) {
      const owner = comparedOwner(row, chosenParents);
      const key = filesKey(owner);
      if (expanded.has(ownerKey(row)) && !requested.current.has(key)) {
        requested.current.add(key);
        vscode.postMessage({ type: 'expandCommit', ...owner });
      }
    }
  }, [vscode, commits, results.rows, comparison, expanded, chosenParents]);

  const hovered = hover.target?.commit.hash;
  // Asks again on each hover until details arrive: a failed load posts no reply.
  useEffect(() => {
    if (hovered !== undefined && !details.has(hovered)) {
      vscode.postMessage({ type: 'loadCommitDetails', hash: hovered });
    }
  }, [vscode, hovered, details]);
  const hoveredDetails = hovered === undefined ? undefined : details.get(hovered);
  const hoverShown = hover.target !== undefined && hoveredDetails !== undefined;

  /** `parent` undefined: the first parent. */
  const chooseParent = (hash: string, parent: string | undefined): void => {
    const parents = new Map(chosenParents);
    if (parent === undefined) {
      parents.delete(hash);
    } else {
      parents.set(hash, parent);
    }
    setChosenParents(parents);
    saveState({ chosenParents: [...parents] });
  };

  /** `key`: the `ownerKey` of a commit or changes row. */
  const toggle = (key: string): void => {
    const next = new Set(expanded);
    if (!next.delete(key)) {
      next.add(key);
    } else if (chosenParents.has(key)) {
      // A collapsed merge expands against its first parent again.
      chooseParent(key, undefined);
    }
    setExpanded(next);
    saveState({ expanded: [...next] });
  };

  const expand = (key: string): void => {
    if (!expanded.has(key)) {
      toggle(key);
    }
  };

  const openDiff = (owner: FilesOwner, path: string, preview: boolean): void => {
    vscode.postMessage({ type: 'openDiff', ...comparedOwner(owner, chosenParents), path, preview });
  };

  const startReview = (owner: FilesOwner, path?: string): void => {
    const compared = comparedOwner(owner, chosenParents);
    if (path !== undefined) {
      vscode.postMessage({ type: 'startReview', ...compared, path });
      return;
    }
    // The review's file is marked in the file list.
    expand(ownerKey(owner));
    vscode.postMessage({ type: 'startReview', ...compared });
  };

  /** `hostAllBranches`: the host asked to search all branches for this text; see `searchedInput`. */
  const changeSearch = (input: SearchInput, hostAllBranches = false): void => {
    hover.hide();
    const next = narrowWhenCleared(input);
    const { saved, restore } = scrollAcrossSearch(searching, next.text.trim() !== '', state.current.scrollTop, state.current.preSearchScrollTop);
    const broadText = hostAllBranches || next.text === allBranchesText ? next.text : undefined;
    setSearch(next);
    setAllBranchesText(broadText);
    saveState({ search: next, allBranchesText: broadText, preSearchScrollTop: saved, ...(restore === undefined ? {} : { scrollTop: restore }) });
    if (restore !== undefined) {
      setGraphScroll({ top: restore });
    }
  };

  // Anywhere in the view: in the search box, or on a result being reviewed. A shown hover card's own listener takes Escape.
  const clearSearchOnEscape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !hasModifier(event) && search.text !== '' && !hoverShown) {
      changeSearch({ ...search, text: '' });
    }
  };

  const changeSearchMode = (mode: SearchMode): void => {
    hover.hide();
    searchModeNow.current = mode;
    // A search the debounce holds back reads the mode as it is sent.
    if (mode === 'filter' && searching && !searchGraphed.current && flushSearch.current === undefined) {
      setGraphRequests((requests) => requests + 1);
    }
    setSearchMode(mode);
    saveState({ searchMode: mode });
  };

  showSearchRequests.current = ({ text, allBranches }) => {
    changeSearchMode('filter');
    changeSearch({ ...search, text }, allBranches === true);
  };

  revealRequests.current = ({ hash, path }) => {
    const rowReveal: RowReveal = { key: hash, align: 'centre' };
    if (path !== undefined) {
      expand(hash);
      // Blame gives a merge only lines no parent has: the file is listed against whichever parent is chosen.
      setMarkedFile({ ...comparedOwner({ hash }, chosenParents), path });
    }
    if (path !== undefined && filtering) {
      changeSearchMode('highlight');
      setPendingReveal(rowReveal);
    } else {
      setReveal(rowReveal);
    }
    setRevealed({ key: hash });
    // Tabbing into the tree lands on the current match.
    setFocusedKey(hash);
  };

  useEffect(() => {
    if (!filtering && pendingReveal !== undefined) {
      setReveal(pendingReveal);
      setPendingReveal(undefined);
    }
  }, [pendingReveal, filtering]);

  // Show in Graph unmounts Filter's results, and the focus with them.
  const focusGraph = useRef(false);
  useEffect(() => {
    if (focusGraph.current && !filtering && graphElement.current !== null) {
      focusGraph.current = false;
      graphElement.current.focus();
    }
  });

  const showInGraph = (hash: string): void => {
    focusGraph.current = true;
    changeSearchMode('highlight');
    // A search sent after the reveal would drop it.
    flushSearch.current?.();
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

  const closeComparison = (): void => {
    vscode.postMessage({ type: 'closeComparison' });
  };

  const loadNextPage = useCallback(() => {
    vscode.postMessage({ type: 'loadNextPage' });
  }, [vscode]);
  const retry = (): void => {
    vscode.postMessage({ type: 'retry' });
  };
  const saveScrollTop = useCallback(
    (scrollTop: number) => {
      saveState({ scrollTop });
    },
    [saveState],
  );
  // VirtualList asks for the next page once per rows identity.
  const shownFiles = useMemo(() => listedFiles(expanded, files, chosenParents), [expanded, files, chosenParents]);
  const rows = useMemo(
    () => flattenRows(commits ?? [], expanded, shownFiles, fileLayout, compactFolders),
    [commits, expanded, shownFiles, fileLayout, compactFolders],
  );
  const matches = useMemo(
    () => new Set(searching && !filtering ? results.rows.map((row) => row.hash) : []),
    [searching, filtering, results.rows],
  );
  const matchClass = (hash: string): string => (matches.has(hash) ? (hash === revealed?.key ? ' match current-match' : ' match') : '');
  const resultRows = useMemo(
    () => flattenResults(results.rows, expanded, shownFiles, fileLayout, compactFolders),
    [results.rows, expanded, shownFiles, fileLayout, compactFolders],
  );
  const currentMatch = useMemo(
    () => (revealed === undefined || !matches.has(revealed.key) ? undefined : rows.find((row) => row.kind === 'commit' && row.commit.hash === revealed.key)),
    [revealed, matches, rows],
  );

  const listed: readonly ViewRow<ListedCommit>[] = filtering ? resultRows : rows;
  // Kept by key: rows above the focused one come and go as commits expand and collapse.
  const focusedIndex = useMemo(() => (focusedKey === undefined ? -1 : listed.findIndex((row) => rowKey(row) === focusedKey)), [listed, focusedKey]);
  const graphTree: TreeModel = {
    rows: listed,
    focusedIndex,
    setFocusedKey,
    setReveal,
    element: graphElement,
    label: strings.graphLabel,
    listSize: filtering ? (results.done ? results.rows.length : -1) : historyEnded ? (commits?.length ?? 0) : -1,
    idPrefix: 'row',
  };
  const comparisonRows = useMemo(
    () => (comparison === undefined ? [] : flattenComparison(comparison, expanded, shownFiles, fileLayout, compactFolders)),
    [comparison, expanded, shownFiles, fileLayout, compactFolders],
  );
  const comparisonTree: TreeModel = {
    rows: comparisonRows,
    focusedIndex: comparisonRows.findIndex((row) => rowKey(row) === comparisonFocusedKey),
    setFocusedKey: setComparisonFocusedKey,
    setReveal: setComparisonReveal,
    element: comparisonElement,
    label: strings.comparison,
    listSize: 1,
    idPrefix: 'comparison-row',
  };
  const revealRow = (tree: TreeModel, row: ViewRow<ListedCommit>, onShown?: RowReveal['onShown']): void => {
    tree.setReveal({ key: rowKey(row), align: 'nearest', ...(onShown === undefined ? {} : { onShown }) });
  };

  const onTreeKeyDown = (tree: TreeModel, event: KeyboardEvent): void => {
    // A row's button handles its own Enter and Space.
    if (event.target !== event.currentTarget) {
      return;
    }
    const action = treeKeyAction(event, tree.rows, tree.focusedIndex, expanded);
    if (action === undefined || (action.kind === 'showInGraph' && !filtering)) {
      return;
    }
    event.preventDefault();
    hover.hide();
    switch (action.kind) {
      case 'focus': {
        const row = tree.rows[action.index];
        if (row !== undefined) {
          tree.setFocusedKey(rowKey(row));
          revealRow(tree, row);
        }
        break;
      }
      case 'toggle':
        toggle(action.key);
        break;
      case 'open':
        openDiff(action.owner, action.path, action.preview);
        break;
      case 'review':
        startReview(action.owner, action.path);
        break;
      case 'showInGraph':
        showInGraph(action.hash);
        break;
      case 'closeComparison':
        closeComparison();
        break;
    }
  };

  // Shift+F10 and the menu key target the tree; VS Code reads the menu's context from the event's target and up.
  const onTreeContextMenu = (tree: TreeModel, event: MouseEvent): void => {
    if (event.target !== event.currentTarget) {
      return;
    }
    event.stopPropagation();
    const row = tree.rows[tree.focusedIndex];
    if (row !== undefined) {
      revealRow(tree, row, (element) => {
        const { left, bottom } = element.getBoundingClientRect();
        element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left, clientY: bottom }));
      });
    }
  };

  showHoverRequests.current = () => {
    const row = listed[focusedIndex];
    const treeElement = graphElement.current;
    if (row?.kind === 'commit' && treeElement !== null && document.activeElement === treeElement && document.hasFocus()) {
      revealRow(graphTree, row, (element) => {
        hover.showFor(row.commit, element, treeElement);
      });
    }
  };

  const treeAttributes = (tree: TreeModel): Omit<HTMLAttributes<HTMLUListElement>, 'class' | 'style'> => ({
    ref: tree.element,
    role: 'tree',
    'aria-label': tree.label,
    tabIndex: 0,
    onKeyDown: (event) => {
      onTreeKeyDown(tree, event);
    },
    onContextMenu: (event) => {
      onTreeContextMenu(tree, event);
    },
    onFocus: (event) => {
      vscode.postMessage({ type: 'treeFocus', focused: true });
      // VS Code's trees focus a row as they gain focus; a click then moves it to the clicked row.
      if (tree.focusedIndex === -1 && tree.rows.length > 0) {
        const scroller = event.currentTarget.parentElement;
        const firstVisible = Math.ceil((scroller?.scrollTop ?? 0) / SWIMLANE_HEIGHT);
        const row = tree.rows[Math.min(firstVisible, tree.rows.length - 1)];
        tree.setFocusedKey(row === undefined ? undefined : rowKey(row));
      }
    },
    onBlur: () => {
      vscode.postMessage({ type: 'treeFocus', focused: false });
    },
  });

  const renderRow = (tree: TreeModel) => (row: ViewRow<ListedCommit>, index: number): JSX.Element => {
    const item: TreeItemProps = {
      row,
      id: virtualRowId(index, tree.idPrefix),
      label: rowLabel(row, strings, formatRelativeDate, selectedForCompare),
      focused: index === tree.focusedIndex,
      listSize: tree.listSize,
      focusRow: () => {
        tree.setFocusedKey(rowKey(row));
      },
    };
    return row.kind === 'comparison' ? (
      <ComparisonItem
        item={item}
        row={row.comparison}
        expanded={expanded.has(ownerKey(row.comparison))}
        onToggle={() => {
          toggle(ownerKey(row.comparison));
        }}
        onClose={closeComparison}
      />
    ) : row.kind === 'changes' ? (
      <ChangesItem
        item={item}
        row={row.changes}
        expanded={expanded.has(row.changes.direction)}
        onToggle={() => {
          toggle(row.changes.direction);
        }}
      />
    ) : row.kind === 'folder' ? (
      <TreeItem item={item} class="row folder" expanded title={row.path}>
        <FileLanes owner={row.owner} />
        <span class="name" style={indent(row.depth)}>
          {row.name}
        </span>
      </TreeItem>
    ) : row.kind === 'commit' ? (
      <TreeItem
        item={item}
        class={(expanded.has(row.commit.hash) ? 'row commit expanded' : 'row commit') + matchClass(row.commit.hash)}
        expanded={expanded.has(row.commit.hash)}
        data-vscode-context={menuContext({
          webviewSection: 'commit',
          hash: row.commit.hash,
          ...(commitLinks ? { openOnRemote: true } : {}),
          ...(selectedForCompare !== undefined && selectedForCompare !== row.commit.hash ? { compareWithSelected: true } : {}),
        })}
        onClick={() => {
          toggle(row.commit.hash);
        }}
        onContextMenu={hover.hide}
        onMouseDown={hover.hide}
        onMouseEnter={(event) => {
          hover.enterRow(row.commit, event.currentTarget);
        }}
        onMouseLeave={hover.leave}
        aria-keyshortcuts={filtering ? 'Control+Enter Meta+Enter' : undefined}
      >
        {'graph' in row.commit && <Graph graph={row.commit.graph} />}
        {row.commit.hash === selectedForCompare && <span class="codicon codicon-git-compare compare-mark" title={strings.selectedForCompare} />}
        <span class="subject">{row.commit.subject}</span>
        <RowRefBadges refs={row.commit.refs} mode={badges} />
        {showAuthorAndDate && <AuthorAndDate commit={row.commit} />}
        {expanded.has(row.commit.hash) && (
          <ParentPicker
            parents={mergeParents.get(row.commit.hash) ?? []}
            parent={chosenParents.get(row.commit.hash)}
            onChoose={(parent) => {
              chooseParent(row.commit.hash, parent);
            }}
          />
        )}
        {filtering && (
          <button
            type="button"
            class="row-action"
            // The row's Ctrl+Enter: a tree is one Tab stop.
            tabIndex={-1}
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
      </TreeItem>
    ) : (
      <FileRow
        item={item}
        owner={row.owner}
        compared={comparedOwner(row.owner, chosenParents)}
        file={row.file}
        depth={row.depth}
        marked={markedFile}
        onOpen={(preview) => {
          openDiff(row.owner, row.file.path, preview);
        }}
      />
    );
  };

  if (emptyState !== undefined) {
    // Replaces the whole view; an alert is read out as it appears.
    return (
      <div class="empty-state" role="alert">
        <p>{strings[emptyState.reason]}</p>
        {emptyState.reason === 'gitFailed' && <p class="detail">{emptyState.message}</p>}
      </div>
    );
  }

  return (
    <div class="app" onKeyDown={clearSearchOnEscape}>
      {/* Focus stays in the search box while Enter moves between matches. */}
      <div class="visually-hidden" aria-live="polite">
        {currentMatch === undefined ? '' : rowLabel(currentMatch, strings, formatRelativeDate, selectedForCompare)}
      </div>
      <SearchBox
        input={search}
        results={searching ? results : undefined}
        history={searchHistory}
        mode={searchMode}
        onModeChange={changeSearchMode}
        onKeyDown={jumpToMatchOnEnter}
        onInput={changeSearch}
      />
      {gitError?.nextPage === false && <GitError message={gitError.message} onRetry={retry} />}
      {comparison !== undefined && (
        <div class="comparison-pane">
          <VirtualList
            items={comparisonRows}
            rowHeight={SWIMLANE_HEIGHT}
            itemKey={rowKey}
            renderItem={renderRow(comparisonTree)}
            listAttributes={treeAttributes(comparisonTree)}
            activeIndex={comparisonTree.focusedIndex}
            idPrefix={comparisonTree.idPrefix}
            reveal={comparisonReveal}
            onNearEnd={undefined}
            restoreScrollTop={undefined}
          />
        </div>
      )}
      {filtering ? (
        <VirtualList
          key="results"
          items={resultRows}
          rowHeight={SWIMLANE_HEIGHT}
          itemKey={rowKey}
          renderItem={renderRow(graphTree)}
          listAttributes={treeAttributes(graphTree)}
          activeIndex={focusedIndex}
          reveal={reveal}
          onNearEnd={undefined}
          restoreScrollTop={undefined}
        />
      ) : commits === undefined ? undefined : (
        <VirtualList
          key="graph"
          items={rows}
          rowHeight={SWIMLANE_HEIGHT}
          itemKey={rowKey}
          renderItem={renderRow(graphTree)}
          listAttributes={treeAttributes(graphTree)}
          activeIndex={focusedIndex}
          // Retry reads a failed page again; scrolling doesn't.
          onNearEnd={historyEnded || gitError?.nextPage === true ? undefined : loadNextPage}
          // Read at mount: the graph remounts where it was before the search.
          restoreScrollTop={state.current.scrollTop}
          reveal={reveal}
          scrollTo={graphScroll}
          onScroll={saveScrollTop}
          footer={gitError?.nextPage === true && <GitError message={gitError.message} onRetry={retry} />}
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

/** Git failed with rows shown; an alert is read out as it appears. */
function GitError({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }): JSX.Element {
  return (
    <div class="git-error" role="alert">
      <p>{strings.gitFailed}</p>
      <p class="detail">{message}</p>
      <button type="button" onClick={onRetry}>
        {strings.retry}
      </button>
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

interface TreeItemProps {
  readonly row: ViewRow<ListedCommit>;
  /** Its `virtualRowId`. */
  readonly id: string;
  /** Accessible name. */
  readonly label: string;
  /** VS Code's list focus: the row keys act on, outlined while the tree has focus. */
  readonly focused: boolean;
  /** Top-level rows in the list; -1 while more may load. */
  readonly listSize: number;
  /** Called on click. */
  readonly focusRow: () => void;
}

/** A row of the tree; the `<ul>` keeps DOM focus and points at the focused row, so focus survives the row scrolling out of the rendered window. */
function TreeItem({
  item: { row, id, label, focused, listSize, focusRow },
  class: className,
  expanded,
  onClick,
  ...attributes
}: {
  readonly item: TreeItemProps;
  readonly class: string;
  readonly expanded?: boolean;
} & Omit<LiHTMLAttributes, 'class' | 'role' | 'id'>): JSX.Element {
  return (
    <li
      {...attributes}
      id={id}
      role="treeitem"
      class={focused ? `${className} focused` : className}
      aria-level={rowLevel(row)}
      aria-posinset={row.position}
      aria-setsize={'setSize' in row ? row.setSize : listSize}
      aria-expanded={expanded}
      aria-label={label}
      onClick={(event) => {
        focusRow();
        onClick?.(event);
      }}
    />
  );
}

function ChangesItem({
  item,
  row,
  expanded,
  onToggle,
}: {
  readonly item: TreeItemProps;
  readonly row: ChangesRow;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}): JSX.Element {
  return (
    <TreeItem
      item={item}
      class={expanded ? 'row changes expanded' : 'row changes'}
      expanded={expanded}
      // No menu, as on the built-in graph's changes rows; VS Code's Cut, Copy and Paste would act on no text.
      data-vscode-context={JSON.stringify({ preventDefaultContextMenuItems: true })}
      onClick={onToggle}
    >
      <Graph graph={row.graph} />
      <span class="subject">
        {changesTitle(row, strings)}
        <span class="description">{row.ref}</span>
      </span>
    </TreeItem>
  );
}

/** Pinned above the graph; hover shows both sides' subjects. */
function ComparisonItem({
  item,
  row,
  expanded,
  onToggle,
  onClose,
}: {
  readonly item: TreeItemProps;
  readonly row: ComparisonRow;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  return (
    <TreeItem
      item={item}
      class={expanded ? 'row comparison expanded' : 'row comparison'}
      expanded={expanded}
      title={comparisonSides(row, strings).join('\n')}
      data-vscode-context={JSON.stringify({ preventDefaultContextMenuItems: true })}
      aria-keyshortcuts="Delete"
      onClick={onToggle}
    >
      <span class="codicon codicon-git-compare compare-icon" />
      <span class="subject">{comparisonTitle(row, strings)}</span>
      <button
        type="button"
        class="row-action"
        // The row's Delete: a tree is one Tab stop.
        tabIndex={-1}
        title={strings.closeComparison}
        aria-label={strings.closeComparison}
        onClick={(event) => {
          // Not a click on the row, which expands it.
          event.stopPropagation();
          onClose();
        }}
      >
        <span class="codicon codicon-close" />
      </button>
    </TreeItem>
  );
}

function FileRow({
  item,
  owner,
  compared,
  file,
  depth,
  marked,
  onOpen,
}: {
  readonly item: TreeItemProps;
  readonly owner: FilesRow<ListedCommit>;
  /** What the file is listed against; see `comparedOwner`. */
  readonly compared: FilesOwner;
  readonly file: FileChange;
  /** Tree layout only. */
  readonly depth: number | undefined;
  /** The review's file or the revealed line's, in whichever file list. */
  readonly marked: ReviewFileMessage['file'];
  readonly onOpen: (preview: boolean) => void;
}): JSX.Element {
  const current = marked !== undefined && marked.path === file.path && filesKey(marked) === filesKey(compared);
  const slash = file.path.lastIndexOf('/');
  return (
    <TreeItem
      item={item}
      class={current ? 'row file current' : 'row file'}
      aria-current={current}
      data-vscode-context={menuContext({ webviewSection: 'file', ...compared, path: file.path })}
      title={file.oldPath === undefined ? file.path : `${file.oldPath} → ${file.path}`}
      onClick={() => {
        onOpen(true);
      }}
      onDblClick={() => {
        onOpen(false);
      }}
    >
      <FileLanes owner={owner} />
      <span class="name" style={indent(depth ?? 0)}>
        {file.path.slice(slash + 1)}
      </span>
      {/* Empty in tree layout, where folder rows show the directory; it still pushes the status right. */}
      <span class="description">{depth === undefined ? file.path.slice(0, Math.max(slash, 0)) : ''}</span>
      <span class={`status status-${file.status}`}>{file.status}</span>
    </TreeItem>
  );
}

/** The parent an expanded merge row lists its files against; nothing for other commits. */
function ParentPicker({
  parents,
  parent,
  onChoose,
}: {
  /** Empty until the merge's files arrive, and for other commits. */
  readonly parents: readonly string[];
  /** Absent: the first. */
  readonly parent: string | undefined;
  readonly onChoose: (parent: string | undefined) => void;
}): JSX.Element | null {
  if (parents.length < 2) {
    return null;
  }
  const labels = parentLabels(parents, strings);
  return (
    <select
      class="parent-picker"
      title={strings.compareWithParent}
      aria-label={strings.compareWithParent}
      value={parent ?? parents[0]}
      // Neither a click on the row, which collapses it, nor a key of the tree.
      onClick={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
      onChange={(event) => {
        const chosen = event.currentTarget.value;
        onChoose(chosen === parents[0] ? undefined : chosen);
      }}
    >
      {parents.map((hash, i) => (
        <option key={hash} value={hash}>
          {labels[i]}
        </option>
      ))}
    </select>
  );
}

/** The row's node lane continues below it; the built-in graph draws it thick under an expanded row. A row without lanes, a
 * search result or the Comparison, indents its files by one. */
function FileLanes({ owner }: { readonly owner: FilesRow<ListedCommit> }): JSX.Element {
  if (!('graph' in owner)) {
    return <LanePlaceholder lanes={[]} />;
  }
  const { graph } = owner;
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
