import type { JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PROTOCOL_VERSION, type CommitDetails, type CommitRow, type FileChange, type HostMessage } from '../protocol';
import { CommitHover, useHover } from './CommitHover';
import { Graph, LanePlaceholder, SWIMLANE_HEIGHT } from './Graph';
import { formatRelativeDate } from './l10n';
import { RowRefBadges } from './RefBadges';
import { flattenRows, type ViewRow } from './rows';
import { VirtualList } from './VirtualList';
import type { VsCodeApi, WebviewState } from './vscodeApi';

export function App({ vscode }: { readonly vscode: VsCodeApi }): JSX.Element {
  const [commits, setCommits] = useState<readonly CommitRow[]>([]);
  const [historyEnded, setHistoryEnded] = useState(false);
  const [files, setFiles] = useState<ReadonlyMap<string, readonly FileChange[]>>(new Map());
  const state = useRef<WebviewState>(vscode.getState() ?? { scrollTop: 0, expanded: [] });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(state.current.expanded));
  const [restoreScrollTop] = useState(() => vscode.getState()?.scrollTop);
  const requested = useRef(new Set<string>());
  const [details, setDetails] = useState<ReadonlyMap<string, CommitDetails>>(new Map());
  const [showAuthorAndDate, setShowAuthorAndDate] = useState(false);
  const hover = useHover();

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
          setCommits(message.rows);
          setHistoryEnded(false);
          break;
        case 'appendRows':
          if (message.rows.length === 0) {
            setHistoryEnded(true);
          } else {
            setCommits((loaded) => loaded.concat(message.rows));
          }
          break;
        case 'commitFiles':
          setFiles((current) => new Map(current).set(message.hash, message.files));
          break;
        case 'commitDetails':
          setDetails((current) => new Map(current).set(message.hash, message.details));
          break;
        case 'settings':
          setShowAuthorAndDate(message.showAuthorAndDate);
          break;
      }
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [vscode]);

  // Only loaded commits ask for files, so restored hashes that left the history cost nothing.
  useEffect(() => {
    for (const { hash } of commits) {
      if (expanded.has(hash) && !requested.current.has(hash)) {
        requested.current.add(hash);
        vscode.postMessage({ type: 'expandCommit', hash });
      }
    }
  }, [vscode, commits, expanded]);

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
  const rows = useMemo(() => flattenRows(commits, expanded, files), [commits, expanded, files]);

  return (
    <>
      <VirtualList
        items={rows}
        rowHeight={SWIMLANE_HEIGHT}
        itemKey={(row: ViewRow) => (row.kind === 'commit' ? row.commit.hash : `${row.commit.hash}:${row.file.path}`)}
        renderItem={(row: ViewRow) =>
          row.kind === 'commit' ? (
            <li
              class={expanded.has(row.commit.hash) ? 'row expanded' : 'row'}
              onClick={() => {
                toggle(row.commit.hash);
              }}
              onMouseEnter={(event) => {
                hover.enterRow(row.commit, event.currentTarget);
              }}
              onMouseLeave={hover.leave}
            >
              <Graph graph={row.commit.graph} />
              <span class="subject">{row.commit.subject}</span>
              <RowRefBadges refs={row.commit.refs} />
              {showAuthorAndDate && (
                <>
                  <span class="row-detail author">{row.commit.author}</span>
                  <span class="row-detail">{formatRelativeDate(row.commit.authorDate)}</span>
                </>
              )}
            </li>
          ) : (
            <FileRow
              commit={row.commit}
              file={row.file}
              onOpen={(preview) => {
                openDiff(row.commit.hash, row.file.path, preview);
              }}
            />
          )
        }
        onNearEnd={historyEnded ? undefined : loadNextPage}
        restoreScrollTop={restoreScrollTop}
        onScroll={(scrollTop) => {
          hover.hide();
          saveScrollTop(scrollTop);
        }}
      />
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
    </>
  );
}

function FileRow({
  commit: { graph },
  file,
  onOpen,
}: {
  readonly commit: CommitRow;
  readonly file: FileChange;
  readonly onOpen: (preview: boolean) => void;
}): JSX.Element {
  const slash = file.path.lastIndexOf('/');
  return (
    <li
      class="row file"
      title={file.oldPath === undefined ? file.path : `${file.oldPath} → ${file.path}`}
      onClick={() => {
        onOpen(true);
      }}
      onDblClick={() => {
        onOpen(false);
      }}
    >
      {/* The commit's node lane continues to its first parent; the built-in graph draws it thick under an expanded commit. */}
      <LanePlaceholder
        lanes={graph.outputLanes}
        {...(graph.curves.some((curve) => curve.kind === 'outOfNode') ? { highlight: graph.node } : {})}
      />
      <span class="name">{file.path.slice(slash + 1)}</span>
      <span class="description">{file.path.slice(0, Math.max(slash, 0))}</span>
      <span class={`status status-${file.status}`}>{file.status}</span>
    </li>
  );
}
