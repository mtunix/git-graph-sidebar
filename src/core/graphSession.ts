import { parseWebviewMessage, type CommitRow, type HostMessage } from '../protocol';
import { runGit } from './git';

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
        ['-z', '--format=%H%x00%s', `--max-count=${String(pageSize)}`, 'HEAD', '--'],
        this.abort.signal,
      );
    } catch (error) {
      if (this.abort.signal.aborted) {
        return;
      }
      throw error;
    }
    this.post({ type: 'rows', rows: parseRows(output) });
  }
}

/** Every field of `-z --format=%H%x00%s` output ends in NUL. */
function parseRows(output: string): CommitRow[] {
  const fields = output.split('\0');
  const rows: CommitRow[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    rows.push({ hash: fields[i] ?? '', subject: fields[i + 1] ?? '' });
  }
  return rows;
}
