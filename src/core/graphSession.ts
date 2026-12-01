import { parseWebviewMessage, type HostMessage, type WebviewMessage } from '../protocol';
import { readCommitFiles, type CommitFiles } from './commitFiles';
import { runGit } from './git';
import { LaneLayout, toRowGraph, type ISCMHistoryItem } from './laneLayout';
import type { DiffRequest, RevisionFile } from './revision';

export const DEFAULT_PAGE_SIZE = 200;

export interface GraphSessionOptions {
  readonly repositoryRoot: string;
  readonly gitPath: string;
  readonly pageSize: number;
}

/** Git state of one repository, driven by webview messages; answers through `post`, opens diffs through `openDiff`. */
export class GraphSession {
  private readonly abort = new AbortController();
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
      if (this.abort.signal.aborted) {
        return;
      }
      throw error;
    }
  }

  /** Kills running git processes; later results are dropped. */
  dispose(): void {
    this.abort.abort();
  }

  private async dispatch(request: WebviewMessage): Promise<void> {
    switch (request.type) {
      case 'ready':
        await this.loadFirstPage();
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
        const { repositoryRoot } = this.options;
        const left: RevisionFile =
          file.status === 'A' || parent === undefined
            ? { repositoryRoot, path }
            : { repositoryRoot, revision: parent, path: file.oldPath ?? path };
        const right: RevisionFile = file.status === 'D' ? { repositoryRoot, path } : { repositoryRoot, revision: hash, path };
        await this.openDiff({ commit: hash, left, right, preview });
        return;
      }
    }
  }

  private filesOf(hash: string): Promise<CommitFiles> {
    let files = this.commitFiles.get(hash);
    if (files === undefined) {
      const { gitPath, repositoryRoot } = this.options;
      files = readCommitFiles(gitPath, repositoryRoot, hash, this.abort.signal);
      files.catch(() => this.commitFiles.delete(hash));
      this.commitFiles.set(hash, files);
    }
    return files;
  }

  private async loadFirstPage(): Promise<void> {
    const { gitPath, repositoryRoot, pageSize } = this.options;
    const output = await runGit(
      gitPath,
      repositoryRoot,
      'log',
      ['-z', '--topo-order', '--format=%H%x00%P%x00%s', `--max-count=${String(pageSize)}`, 'HEAD', '--'],
      this.abort.signal,
    );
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
