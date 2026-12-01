import { parseWebviewMessage, type HostMessage } from '../protocol';
import { runGit } from './git';
import { LaneLayout, toRowGraph, type ISCMHistoryItem } from './laneLayout';

export const DEFAULT_PAGE_SIZE = 200;

export interface GraphSessionOptions {
  readonly repositoryRoot: string;
  readonly gitPath: string;
  readonly pageSize: number;
}

/** Git state of one repository, driven by webview messages; answers through `post`. */
export class GraphSession {
  private readonly abort = new AbortController();

  constructor(
    private readonly options: GraphSessionOptions,
    private readonly post: (message: HostMessage) => void,
  ) {}

  /** Rejects on a malformed message or a git failure; resolves silently once disposed. */
  async handle(message: unknown): Promise<void> {
    parseWebviewMessage(message);
    await this.loadFirstPage();
  }

  /** Kills running git processes; later results are dropped. */
  dispose(): void {
    this.abort.abort();
  }

  private async loadFirstPage(): Promise<void> {
    const { gitPath, repositoryRoot, pageSize } = this.options;
    let output: string;
    try {
      output = await runGit(
        gitPath,
        repositoryRoot,
        'log',
        ['-z', '--topo-order', '--format=%H%x00%P%x00%s', `--max-count=${String(pageSize)}`, 'HEAD', '--'],
        this.abort.signal,
      );
    } catch (error) {
      if (this.abort.signal.aborted) {
        return;
      }
      throw error;
    }
    const viewModels = new LaneLayout().append(parseCommits(output));
    this.post({
      type: 'rows',
      rows: viewModels.map((viewModel) => ({
        hash: viewModel.historyItem.id,
        subject: viewModel.historyItem.subject,
        graph: toRowGraph(viewModel),
      })),
    });
  }
}

type Commit = ISCMHistoryItem & { readonly subject: string };

/** Every field of `-z --format=%H%x00%P%x00%s` output ends in NUL. */
function parseCommits(output: string): Commit[] {
  const fields = output.split('\0');
  const commits: Commit[] = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const parents = fields[i + 1] ?? '';
    commits.push({ id: fields[i] ?? '', parentIds: parents === '' ? [] : parents.split(' '), subject: fields[i + 2] ?? '' });
  }
  return commits;
}
