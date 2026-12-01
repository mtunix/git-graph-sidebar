import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PROTOCOL_VERSION, type CommitRow, type FileChange, type HostMessage } from '../protocol';
import { Graph, LanePlaceholder } from './Graph';
import { flattenRows } from './rows';
import type { VsCodeApi, WebviewState } from './vscodeApi';

export function App({ vscode }: { readonly vscode: VsCodeApi }): JSX.Element {
  const [commits, setCommits] = useState<readonly CommitRow[]>([]);
  const [files, setFiles] = useState<ReadonlyMap<string, readonly FileChange[]>>(new Map());
  const state = useRef<WebviewState>(vscode.getState() ?? { scrollTop: 0, expanded: [] });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(state.current.expanded));
  const list = useRef<HTMLUListElement>(null);
  const restoreScrollTop = useRef<number | undefined>(state.current.scrollTop);
  const requested = useRef(new Set<string>());

  const saveState = (patch: Partial<WebviewState>): void => {
    state.current = { ...state.current, ...patch };
    vscode.setState(state.current);
  };

  useEffect(() => {
    // Only the extension host posts to the webview, and it sends HostMessage.
    const onMessage = ({ data: message }: MessageEvent<HostMessage>): void => {
      switch (message.type) {
        case 'rows':
          setCommits(message.rows);
          break;
        case 'commitFiles':
          setFiles((current) => new Map(current).set(message.hash, message.files));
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

  // The restored scroll position counts the restored file rows above it, so it waits for them.
  useLayoutEffect(() => {
    if (
      list.current !== null &&
      commits.length > 0 &&
      restoreScrollTop.current !== undefined &&
      commits.every(({ hash }) => !expanded.has(hash) || files.has(hash))
    ) {
      list.current.scrollTop = restoreScrollTop.current;
      restoreScrollTop.current = undefined;
    }
  }, [commits, expanded, files]);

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

  return (
    <ul
      class="rows"
      ref={list}
      onScroll={(event) => {
        saveState({ scrollTop: event.currentTarget.scrollTop });
      }}
    >
      {flattenRows(commits, expanded, files).map((row) =>
        row.kind === 'commit' ? (
          <li
            class={expanded.has(row.commit.hash) ? 'row expanded' : 'row'}
            key={row.commit.hash}
            onClick={() => {
              toggle(row.commit.hash);
            }}
          >
            <Graph graph={row.commit.graph} />
            <span class="subject">{row.commit.subject}</span>
          </li>
        ) : (
          <FileRow
            key={`${row.commit.hash}:${row.file.path}`}
            commit={row.commit}
            file={row.file}
            onOpen={(preview) => {
              openDiff(row.commit.hash, row.file.path, preview);
            }}
          />
        ),
      )}
    </ul>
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
