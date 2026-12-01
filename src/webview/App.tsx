import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PROTOCOL_VERSION, type CommitRow, type HostMessage } from '../protocol';
import { Graph } from './Graph';
import type { VsCodeApi } from './vscodeApi';

export function App({ vscode }: { readonly vscode: VsCodeApi }): JSX.Element {
  const [rows, setRows] = useState<readonly CommitRow[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const restoreScrollTop = useRef(vscode.getState()?.scrollTop);

  useEffect(() => {
    // Only the extension host posts to the webview, and it sends HostMessage.
    const onMessage = (event: MessageEvent<HostMessage>): void => {
      setRows(event.data.rows);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready', protocolVersion: PROTOCOL_VERSION });
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [vscode]);

  useLayoutEffect(() => {
    if (list.current !== null && rows.length > 0 && restoreScrollTop.current !== undefined) {
      list.current.scrollTop = restoreScrollTop.current;
      restoreScrollTop.current = undefined;
    }
  }, [rows]);

  return (
    <ul
      class="rows"
      ref={list}
      onScroll={(event) => {
        vscode.setState({ scrollTop: event.currentTarget.scrollTop });
      }}
    >
      {rows.map((row) => (
        <li class="row" key={row.hash}>
          <Graph graph={row.graph} />
          <span class="subject">{row.subject}</span>
        </li>
      ))}
    </ul>
  );
}
