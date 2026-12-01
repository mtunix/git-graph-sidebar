import { spawn } from 'node:child_process';

/** Runs `git <command> <args>` to completion; aborting `signal` kills git and rejects with an AbortError. */
export async function runGit(
  gitPath: string,
  cwd: string,
  command: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  return (await runGitBytes(gitPath, cwd, command, args, signal)).toString('utf8');
}

/** `runGit` with raw stdout, for content that may not be text. */
export function runGitBytes(
  gitPath: string,
  cwd: string,
  command: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(gitPath, [command, ...args], { cwd, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout));
      } else {
        const detail = Buffer.concat(stderr).toString('utf8').trim();
        reject(new Error(`git ${command} exited with code ${String(code)}: ${detail}`));
      }
    });
  });
}
