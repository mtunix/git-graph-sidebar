import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

interface GitProcess {
  readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
  /** Resolves once git exits with 0 and its output is consumed; rejects on another exit code or an abort. */
  readonly exit: Promise<void>;
}

export class GitError extends Error {
  /** Null when git was killed by a signal. */
  constructor(
    message: string,
    readonly exitCode: number | null,
  ) {
    super(message);
  }
}

/** A `%at` or `%ct` timestamp, in epoch seconds, as epoch milliseconds. */
export function epochMilliseconds(seconds: string | undefined): number {
  return Number(seconds) * 1000;
}

/** A `%P` field: the parents' hashes. */
export function parseParentIds(field: string | undefined): string[] {
  return field === undefined || field === '' ? [] : field.split(' ');
}

/** `input` goes to git's stdin. */
function spawnGit(gitPath: string, cwd: string, command: string, args: readonly string[], signal: AbortSignal, input = ''): GitProcess {
  const child = spawn(gitPath, [command, ...args], { cwd, signal, stdio: ['pipe', 'pipe', 'pipe'] });
  // EPIPE when git exits without reading stdin; the exit code reports that failure.
  child.stdin.on('error', () => undefined);
  child.stdin.end(input);
  const stderr: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  const exit = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        const detail = Buffer.concat(stderr).toString('utf8').trim();
        reject(new GitError(`git ${command} exited with code ${String(code)}: ${detail}`, code));
      }
    });
  });
  return { child, exit };
}

/** Runs `git <command> <args>` to completion; aborting `signal` kills git and rejects with an AbortError. `input` goes to
 * git's stdin. */
export async function runGit(gitPath: string, cwd: string, command: string, args: readonly string[], signal: AbortSignal, input = ''): Promise<string> {
  return (await runGitBytes(gitPath, cwd, command, args, signal, input)).toString('utf8');
}

/** `runGit` with raw stdout, for content that may not be text. */
export async function runGitBytes(
  gitPath: string,
  cwd: string,
  command: string,
  args: readonly string[],
  signal: AbortSignal,
  input = '',
): Promise<Buffer> {
  const { child, exit } = spawnGit(gitPath, cwd, command, args, signal, input);
  const stdout: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  await exit;
  return Buffer.concat(stdout);
}

/** `git <command> <args>` output split at NUL, read on demand; git blocks on the full pipe between reads. */
export class GitFieldStream {
  private readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
  private readonly fields: string[] = [];
  private partial = '';
  private wanted = 0;
  private exited = false;
  private failure: Error | undefined;
  private wake: (() => void) | undefined;

  /** `input` goes to git's stdin. Aborting `signal` kills git; pending and later reads reject with an AbortError. */
  constructor(gitPath: string, cwd: string, command: string, args: readonly string[], signal: AbortSignal, input = '') {
    const { child, exit } = spawnGit(gitPath, cwd, command, args, signal, input);
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const parts = (this.partial + chunk).split('\0');
      this.partial = parts.pop() ?? '';
      for (const part of parts) {
        this.fields.push(part);
      }
      if (this.fields.length >= this.wanted) {
        child.stdout.pause();
        this.wake?.();
      }
    });
    exit.then(
      () => {
        this.exited = true;
        this.wake?.();
      },
      (error: unknown) => {
        this.failure = error instanceof Error ? error : new Error(String(error));
        this.exited = true;
        this.wake?.();
      },
    );
  }

  /**
   * Up to `count` fields in whole records, as soon as one record arrived; fewer once output ends.
   * Rejects when git fails or is aborted. One read at a time.
   */
  async read(count: number, recordSize = count): Promise<string[]> {
    this.wanted = recordSize;
    while (this.fields.length < recordSize && !this.exited) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.child.stdout.resume();
      });
    }
    if (this.failure !== undefined) {
      throw this.failure;
    }
    const ready = this.exited ? this.fields.length : this.fields.length - (this.fields.length % recordSize);
    return this.fields.splice(0, Math.min(count, ready));
  }
}
