import { once } from 'node:events';
import { extname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { RegexTerm, SearchCommit } from './searchQuery';

/** Longest a batch of commits may take to match before its search ends. */
export const REGEX_BATCH_TIMEOUT_MS = 2000;

// Bundled next to the extension; under vitest, the source file next to this one.
const WORKER_SCRIPT = join(__dirname, `regexMatcherWorker${extname(__filename)}`);

export class RegexTimeoutError extends Error {
  constructor() {
    super(`The regular expression took longer than ${String(REGEX_BATCH_TIMEOUT_MS / 1000)} s to match`);
  }
}

/** Matches a regex query's terms on a worker thread, which a backtracking pattern can block without blocking this one. */
export class RegexMatcher {
  private worker: Worker | undefined;

  constructor(
    private readonly terms: readonly RegexTerm[],
    private readonly signal: AbortSignal,
  ) {}

  /** Per commit, whether every term matches. Rejects with a RegexTimeoutError past `REGEX_BATCH_TIMEOUT_MS`, or once
   * the signal aborts; either terminates the worker. */
  async match(commits: readonly SearchCommit[]): Promise<readonly boolean[]> {
    // Started here, so the `once` below hears its start-up error: an unheard worker error throws.
    this.worker ??= new Worker(WORKER_SCRIPT, { workerData: this.terms });
    const timeout = AbortSignal.timeout(REGEX_BATCH_TIMEOUT_MS);
    this.worker.postMessage(commits);
    try {
      const replies: unknown[] = await once(this.worker, 'message', { signal: AbortSignal.any([this.signal, timeout]) });
      const [reply] = replies;
      if (!Array.isArray(reply) || reply.length !== commits.length || !reply.every((matched) => typeof matched === 'boolean')) {
        throw new Error('Expected a match per commit from the regex worker');
      }
      return reply;
    } catch (error) {
      this.close();
      throw timeout.aborted && !this.signal.aborted ? new RegexTimeoutError() : error;
    }
  }

  close(): void {
    void this.worker?.terminate();
    this.worker = undefined;
  }
}
