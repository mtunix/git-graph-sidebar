import { GitError, runGit, runGitBytes } from './git';

/** The commit that last changed a line, and the file's path at that commit; `uncommitted`: changed since HEAD, in an
 * untracked file, or the empty line after the last newline. */
export type BlamedLine = { readonly commit: string; readonly path: string } | 'uncommitted';

/** Blames line `line` (from 1) of `contents`, the current text of the repository-relative `path`, saved or not. */
export async function blameLine(gitPath: string, cwd: string, path: string, line: number, contents: string, signal: AbortSignal): Promise<BlamedLine> {
  if (line > lineCount(contents)) {
    return 'uncommitted';
  }
  const range = `${String(line)},${String(line)}`;
  let output: string;
  try {
    // Byte for byte: a path git quotes holds octal escapes of its UTF-8 bytes.
    output = (await runGitBytes(gitPath, cwd, 'blame', ['--porcelain', '--contents', '-', '-L', range, '--', path], signal, contents)).toString('latin1');
  } catch (error) {
    if (error instanceof GitError && !(await inHead(gitPath, cwd, path, signal))) {
      return 'uncommitted';
    }
    throw error;
  }
  const [header = '', ...lines] = output.split('\n');
  const commit = header.split(' ')[0] ?? '';
  if (/^0+$/.test(commit)) {
    return 'uncommitted';
  }
  const filename = lines.find((l) => l.startsWith('filename '));
  if (filename === undefined) {
    throw new Error(`git blame printed no filename for line ${String(line)} of ${path}`);
  }
  return { commit, path: decodePath(filename.slice('filename '.length)) };
}

/** Lines as git counts them: a final newline ends a line, it starts none. */
function lineCount(contents: string): number {
  return contents === '' ? 0 : contents.split('\n').length - (contents.endsWith('\n') ? 1 : 0);
}

/** Git blames from HEAD, so it fails on a path HEAD lacks. */
async function inHead(gitPath: string, cwd: string, path: string, signal: AbortSignal): Promise<boolean> {
  try {
    await runGit(gitPath, cwd, 'cat-file', ['-e', `HEAD:${path}`], signal);
    return true;
  } catch (error) {
    if (error instanceof GitError) {
      return false;
    }
    throw error;
  }
}

const ESCAPES:Readonly<Record<string, string>> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' };

/** A path as git prints it, read as latin1: C-quoted when it holds a quote, a backslash, a control character or, with
 * `core.quotePath`, a non-ASCII byte. */
function decodePath(printed: string): string {
  const unquoted = printed.startsWith('"')
    ? printed.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, escape: string) => (escape.length === 3 ? String.fromCharCode(parseInt(escape, 8)) : (ESCAPES[escape] ?? escape)))
    : printed;
  return Buffer.from(unquoted, 'latin1').toString('utf8');
}
