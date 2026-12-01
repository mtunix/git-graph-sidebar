/** Where a remote URL points: its host, repository path segments, and the origin its web UI is served from. */
interface RemoteLocation {
  /** Lower case, no port. */
  readonly host: string;
  /** `.git` stripped from the last segment. */
  readonly segments: readonly string[];
  /** http(s) remotes browse on their own scheme and port; ssh, git and scp-like ones on https without the port. */
  readonly origin: string;
}

/** The web page of a commit, by its full hash. */
export type CommitUrl = (hash: string) => string;

/** Commit pages on a remote URL's host (GitHub, GitLab, Bitbucket, Azure DevOps); absent for other hosts. */
export function commitUrlFor(remoteUrl: string): CommitUrl | undefined {
  const remote = parseRemoteUrl(remoteUrl);
  if (remote === undefined) {
    return undefined;
  }
  const { host, segments, origin } = remote;
  const repository = (base: string): string => `${base}/${segments.join('/')}`;

  if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
    const [version, org, project, repo, ...rest] = segments;
    if (version !== 'v3' || org === undefined || project === undefined || repo === undefined || rest.length > 0) {
      return undefined;
    }
    const base = host === 'ssh.dev.azure.com' ? `https://dev.azure.com/${org}` : `https://${org}.visualstudio.com`;
    return (hash) => `${base}/${project}/_git/${repo}/commit/${hash}`;
  }
  if (host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) {
    // dev.azure.com paths start with the organization; visualstudio.com hosts name it.
    const git = segments.indexOf('_git');
    const organization = host === 'dev.azure.com' ? 1 : 0;
    return git >= organization && git === segments.length - 2 ? (hash) => `${repository(origin)}/commit/${hash}` : undefined;
  }
  if (isDomain(host, 'bitbucket.org')) {
    return segments.length === 2 ? (hash) => `${repository('https://bitbucket.org')}/commits/${hash}` : undefined;
  }
  const labels = host.split('.');
  if (labels.includes('github')) {
    const base = isDomain(host, 'github.com') ? 'https://github.com' : origin;
    return segments.length === 2 ? (hash) => `${repository(base)}/commit/${hash}` : undefined;
  }
  if (labels.includes('gitlab')) {
    const base = isDomain(host, 'gitlab.com') ? 'https://gitlab.com' : origin;
    return segments.length >= 2 ? (hash) => `${repository(base)}/-/commit/${hash}` : undefined;
  }
  return undefined;
}

/** `domain` or a subdomain such as `ssh.github.com`, which serves ssh on port 443. */
function isDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function parseRemoteUrl(remoteUrl: string): RemoteLocation | undefined {
  if (remoteUrl.includes('://')) {
    let url: URL;
    try {
      url = new URL(remoteUrl);
    } catch {
      return undefined;
    }
    const web = url.protocol === 'https:' || url.protocol === 'http:';
    // URL lowercases the host of http(s) URLs only.
    const host = url.hostname.toLowerCase();
    return toLocation(host, url.pathname, web ? `${url.protocol}//${url.host}` : `https://${host}`);
  }
  // scp-like `[user@]host:path`; git reads a colon after a slash as part of a local path.
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(remoteUrl);
  if (scp?.[1] === undefined || scp[2] === undefined) {
    return undefined;
  }
  const host = scp[1].toLowerCase();
  return toLocation(host, scp[2], `https://${host}`);
}

function toLocation(host: string, path: string, origin: string): RemoteLocation | undefined {
  const segments = path.split('/').filter((segment) => segment !== '');
  const last = segments.pop()?.replace(/\.git$/, '');
  if (host === '' || last === undefined || last === '') {
    return undefined;
  }
  return { host, segments: [...segments, last], origin };
}
