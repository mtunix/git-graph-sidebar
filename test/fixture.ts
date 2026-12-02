import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface Identity {
  readonly name: string;
  readonly email: string;
}

export const DEFAULT_AUTHOR: Identity = { name: 'Ada Lovelace', email: 'ada@example.com' };

/** First fixture timestamp, 2024-01-01T00:00:00Z; each commit, merge and annotated tag advances it by a minute. */
export const FIXTURE_EPOCH_SECONDS = 1_704_067_200;

/** Lines `l1`…`l10`; tests edit single lines of it. */
export const TEN_LINES = 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nl9\nl10\n';

export interface CommitOptions {
  /** Path → content; `null` deletes the file. */
  readonly files?: Readonly<Record<string, string | null>>;
  /** Old path → new path, via `git mv`. */
  readonly renames?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly author?: Identity;
  readonly committer?: Identity;
  readonly date?: Date;
  /** Defaults to the author date. */
  readonly committerDate?: Date;
}

export interface TagOptions {
  /** Annotated tag message; lightweight tag when absent. */
  readonly message?: string;
  readonly target?: string;
}

// The user's git config must not leak into fixtures (signing, hooks, default branch).
const ISOLATED_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

async function git(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = ISOLATED_ENV): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, env });
  return stdout.trimEnd();
}

/** A real git repository in a temp dir with deterministic authors and dates. */
export class FixtureRepo {
  private minutes = 0;
  private readonly tempDirs: string[];

  private constructor(readonly path: string) {
    this.tempDirs = [path];
  }

  /** An empty repository on branch `main`. */
  static async create(): Promise<FixtureRepo> {
    const repo = new FixtureRepo(await mkdtemp(join(tmpdir(), 'ggs-fixture-')));
    await repo.git('init', '--quiet', '--initial-branch=main');
    return repo;
  }

  git(...args: readonly string[]): Promise<string> {
    return git(this.path, args);
  }

  /** Returns the new commit's hash; commits with no file changes are empty commits. */
  async commit(subject: string, options: CommitOptions = {}): Promise<string> {
    for (const [from, to] of Object.entries(options.renames ?? {})) {
      await mkdir(dirname(join(this.path, to)), { recursive: true });
      await this.git('mv', from, to);
    }
    for (const [file, content] of Object.entries(options.files ?? {})) {
      if (content === null) {
        await this.git('rm', '--quiet', file);
      } else {
        const absolute = join(this.path, file);
        await mkdir(dirname(absolute), { recursive: true });
        await writeFile(absolute, content);
        await this.git('add', file);
      }
    }
    const message = options.body === undefined ? subject : `${subject}\n\n${options.body}`;
    await git(this.path, ['commit', '--quiet', '--allow-empty', '--message', message], this.env(options));
    return this.git('rev-parse', 'HEAD');
  }

  async branch(name: string, startPoint = 'HEAD'): Promise<void> {
    await this.git('branch', name, startPoint);
  }

  async checkout(ref: string): Promise<void> {
    await this.git('checkout', '--quiet', ref);
  }

  /** Merge commit (never fast-forward) of `branches` into HEAD; several branches make an octopus merge. */
  async merge(subject: string, ...branches: readonly string[]): Promise<string> {
    await git(this.path, ['merge', '--quiet', '--no-ff', '--message', subject, ...branches], this.env({}));
    return this.git('rev-parse', 'HEAD');
  }

  async tag(name: string, options: TagOptions = {}): Promise<void> {
    const target = options.target ?? 'HEAD';
    if (options.message === undefined) {
      await this.git('tag', name, target);
    } else {
      await git(this.path, ['tag', '--message', options.message, name, target], this.env({}));
    }
  }

  /** Adds a bare repository as remote `name`; returns its path. */
  async addRemote(name: string): Promise<string> {
    const remotePath = await mkdtemp(join(tmpdir(), 'ggs-remote-'));
    this.tempDirs.push(remotePath);
    await git(remotePath, ['init', '--quiet', '--bare']);
    await this.git('remote', 'add', name, remotePath);
    return remotePath;
  }

  async push(remote: string, branch: string, options: { readonly setUpstream?: boolean } = {}): Promise<void> {
    await this.git('push', '--quiet', ...(options.setUpstream === true ? ['--set-upstream'] : []), remote, branch);
  }

  /** Moves a commit's object away: git log then streams the commits above it from the commit graph, and fails. Returns
   * the restore. */
  async hideCommit(hash: string): Promise<() => Promise<void>> {
    await this.git('commit-graph', 'write', '--reachable');
    const object = join(this.path, '.git', 'objects', hash.slice(0, 2), hash.slice(2));
    await rename(object, `${object}.away`);
    return () => rename(`${object}.away`, object);
  }

  async dispose(): Promise<void> {
    await Promise.all(this.tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  }

  private env(options: Pick<CommitOptions, 'author' | 'committer' | 'date' | 'committerDate'>): NodeJS.ProcessEnv {
    const date = options.date === undefined ? `${String(FIXTURE_EPOCH_SECONDS + this.minutes++ * 60)} +0000` : options.date.toISOString();
    const author = options.author ?? DEFAULT_AUTHOR;
    const committer = options.committer ?? author;
    return {
      ...ISOLATED_ENV,
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: committer.name,
      GIT_COMMITTER_EMAIL: committer.email,
      GIT_COMMITTER_DATE: options.committerDate?.toISOString() ?? date,
    };
  }
}
