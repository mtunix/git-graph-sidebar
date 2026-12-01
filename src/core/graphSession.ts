import { parseWebviewMessage, type CommitRef, type CommitRow, type GraphColor, type HostMessage, type WebviewMessage } from '../protocol';
import { readCommitFiles, type CommitFiles } from './commitFiles';
import { parseDecorations } from './decorations';
import { GitFieldStream } from './git';
import { LaneLayout, toRowGraph, type ISCMHistoryItem } from './laneLayout';
import { toDiffRequest, type DiffRequest } from './revision';

export const DEFAULT_PAGE_SIZE = 200;

export interface GraphSessionOptions {
  readonly repositoryRoot: string;
  readonly gitPath: string;
  readonly pageSize: number;
}

/** One pass over the history, page by page; the layout continues across pages. */
interface History {
  readonly abort: AbortController;
  /** Aborted by a reset or by dispose. */
  readonly signal: AbortSignal;
  readonly log: GitFieldStream;
  readonly layout: LaneLayout;
  /** The layout's `colorMap`. */
  readonly colorMap: Map<string, GraphColor | undefined>;
  posted: boolean;
  loading: Promise<void> | undefined;
}

/** Hash, parents, subject, refs; `parseCommits` reads them by position. */
const LOG_FIELDS = ['%H', '%P', '%s', '%D'];

/** Git state of one repository, driven by webview messages; answers through `post`, opens diffs through `openDiff`. */
export class GraphSession {
  private readonly lifetime = new AbortController();
  private history: History | undefined;
  // Commits are immutable, so a commit's file list never goes stale.
  private readonly commitFiles = new Map<string, Promise<CommitFiles>>();

  constructor(
    private readonly options: GraphSessionOptions,
    private readonly post: (message: HostMessage) => void,
    private readonly openDiff: (diff: DiffRequest) => Promise<void>,
  ) {}

  /** Rejects on a malformed message or a git failure; resolves silently once disposed. */
  async handle(message: unknown): Promise<void> {
    const request = parseWebviewMessage(message);
    try {
      await this.dispatch(request);
    } catch (error) {
      if (this.lifetime.signal.aborted) {
        return;
      }
      throw error;
    }
  }

  /** Kills running git processes; later results are dropped. */
  dispose(): void {
    this.lifetime.abort();
  }

  private async dispatch(request: WebviewMessage): Promise<void> {
    switch (request.type) {
      case 'ready':
        this.resetHistory();
        await this.loadNextPage();
        return;
      case 'loadNextPage':
        await this.loadNextPage();
        return;
      case 'expandCommit': {
        const { files } = await this.filesOf(request.hash);
        this.post({ type: 'commitFiles', hash: request.hash, files });
        return;
      }
      case 'openDiff': {
        const { hash, path, preview } = request;
        const { parent, files } = await this.filesOf(hash);
        const file = files.find((f) => f.path === path);
        if (file === undefined) {
          throw new Error(`${path} is not changed by ${hash}`);
        }
        await this.openDiff(toDiffRequest(this.options.repositoryRoot, hash, parent, file, preview));
        return;
      }
    }
  }

  private filesOf(hash: string): Promise<CommitFiles> {
    let files = this.commitFiles.get(hash);
    if (files === undefined) {
      const { gitPath, repositoryRoot } = this.options;
      files = readCommitFiles(gitPath, repositoryRoot, hash, this.lifetime.signal);
      files.catch(() => this.commitFiles.delete(hash));
      this.commitFiles.set(hash, files);
    }
    return files;
  }

  /** Cancels loading; the next page starts over from the newest commit. */
  private resetHistory(): void {
    this.history?.abort.abort();
    this.history = undefined;
  }

  /** Concurrent requests share the page being loaded. */
  private loadNextPage(): Promise<void> {
    const history = (this.history ??= this.openHistory());
    history.loading ??= this.readPage(history).finally(() => {
      history.loading = undefined;
    });
    return history.loading;
  }

  private openHistory(): History {
    const { gitPath, repositoryRoot } = this.options;
    const abort = new AbortController();
    const signal = AbortSignal.any([this.lifetime.signal, abort.signal]);
    const colorMap = new Map<string, GraphColor | undefined>();
    return {
      abort,
      signal,
      log: new GitFieldStream(
        gitPath,
        repositoryRoot,
        'log',
        ['-z', '--topo-order', '--decorate=full', `--format=${LOG_FIELDS.join('%x00')}`, 'HEAD', '--'],
        signal,
      ),
      layout: new LaneLayout({ colorMap }),
      colorMap,
      posted: false,
      loading: undefined,
    };
  }

  /** Posts the first page as `rows`, later ones as `appendRows`. */
  private async readPage(history: History): Promise<void> {
    const { signal } = history;
    let fields: string[];
    try {
      fields = await history.log.read(LOG_FIELDS.length * this.options.pageSize);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      throw error;
    }
    if (signal.aborted) {
      return;
    }
    const commits = parseCommits(fields);
    // TODO(#6): build colorMap and pass current, upstream and base refs from the ref filter, as upstream
    // `_getGraphColorMap`; until then every ref is drawn and takes its commit's colour.
    for (const ref of commits.flatMap((commit) => commit.references)) {
      if (!history.colorMap.has(ref.id)) {
        history.colorMap.set(ref.id, undefined);
      }
    }
    const rows = history.layout.append(commits).map(
      (viewModel): CommitRow => ({
        hash: viewModel.historyItem.id,
        subject: viewModel.historyItem.subject,
        graph: toRowGraph(viewModel),
        refs: viewModel.historyItem.references,
      }),
    );
    this.post({ type: history.posted ? 'appendRows' : 'rows', rows });
    history.posted = true;
  }
}

type Commit = ISCMHistoryItem & { readonly subject: string; readonly references: readonly CommitRef[] };

function parseCommits(fields: readonly string[]): Commit[] {
  const commits: Commit[] = [];
  for (let i = 0; i + LOG_FIELDS.length <= fields.length; i += LOG_FIELDS.length) {
    const parents = fields[i + 1] ?? '';
    commits.push({
      id: fields[i] ?? '',
      parentIds: parents === '' ? [] : parents.split(' '),
      subject: fields[i + 2] ?? '',
      references: parseDecorations(fields[i + 3] ?? ''),
    });
  }
  return commits;
}
