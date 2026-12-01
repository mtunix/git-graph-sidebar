import type { CommitDetails, FileChange, Signature } from '../protocol';
import { epochMilliseconds, runGit } from './git';

/** Author, committer, raw message; `readCommitDetails` reads them by position. */
const FIELDS = ['%an', '%ae', '%at', '%cn', '%ce', '%ct', '%B'];

/** Details of `hash`; `files` is its file list against the first parent. */
export async function readCommitDetails(
  gitPath: string,
  cwd: string,
  hash: string,
  files: readonly FileChange[],
  signal: AbortSignal,
): Promise<CommitDetails> {
  const output = await runGit(gitPath, cwd, 'log', ['--max-count=1', `--format=${FIELDS.join('%x00')}`, hash, '--'], signal);
  const [authorName = '', authorEmail = '', authorDate, committerName = '', committerEmail = '', committerDate, message = ''] =
    output.split('\0');
  const author: Signature = { name: authorName, email: authorEmail, date: epochMilliseconds(authorDate) };
  const committer: Signature = { name: committerName, email: committerEmail, date: epochMilliseconds(committerDate) };
  const stats = {
    files: files.length,
    added: files.reduce((sum, file) => sum + (file.lines?.added ?? 0), 0),
    removed: files.reduce((sum, file) => sum + (file.lines?.removed ?? 0), 0),
  };
  // `log` ends each commit with a newline after the message's own.
  const details = { author, message: message.replace(/\n+$/, ''), stats };
  return committer.name === author.name && committer.email === author.email ? details : { ...details, committer };
}
