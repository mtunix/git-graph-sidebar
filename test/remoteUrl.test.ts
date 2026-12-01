import { describe, expect, it } from 'vitest';
import { commitUrlFor } from '../src/core/remoteUrl';

const hash = 'a'.repeat(40);

describe('commitUrlFor', () => {
  it.each([
    ['GitHub https', 'https://github.com/owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub https without .git, trailing slash', 'https://github.com/owner/repo/', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub https with credentials', 'https://user:token@github.com/owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub ssh', 'ssh://git@github.com/owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub ssh over 443', 'ssh://git@ssh.github.com:443/owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub scp-like', 'git@github.com:owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub scp-like, upper-case host', 'git@GitHub.com:owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub ssh, upper-case host', 'ssh://git@GitHub.com/owner/repo.git', `https://github.com/owner/repo/commit/${hash}`],
    ['GitHub Enterprise https', 'https://github.example.com/owner/repo.git', `https://github.example.com/owner/repo/commit/${hash}`],
    ['GitHub Enterprise scp-like', 'git@github.example.com:owner/repo.git', `https://github.example.com/owner/repo/commit/${hash}`],
    ['GitLab https, subgroups', 'https://gitlab.com/group/sub/repo.git', `https://gitlab.com/group/sub/repo/-/commit/${hash}`],
    ['GitLab scp-like', 'git@gitlab.com:group/repo.git', `https://gitlab.com/group/repo/-/commit/${hash}`],
    ['GitLab ssh over 443', 'ssh://git@altssh.gitlab.com:443/group/repo.git', `https://gitlab.com/group/repo/-/commit/${hash}`],
    ['self-hosted GitLab http with port', 'http://gitlab.example.com:8080/group/repo.git', `http://gitlab.example.com:8080/group/repo/-/commit/${hash}`],
    ['self-hosted GitLab ssh with port', 'ssh://git@gitlab.example.com:2222/group/sub/repo.git', `https://gitlab.example.com/group/sub/repo/-/commit/${hash}`],
    ['self-hosted GitLab scp-like', 'git@git.gitlab.example.com:group/repo.git', `https://git.gitlab.example.com/group/repo/-/commit/${hash}`],
    ['Bitbucket https with user', 'https://user@bitbucket.org/owner/repo.git', `https://bitbucket.org/owner/repo/commits/${hash}`],
    ['Bitbucket scp-like', 'git@bitbucket.org:owner/repo.git', `https://bitbucket.org/owner/repo/commits/${hash}`],
    ['Bitbucket ssh over 443', 'ssh://git@altssh.bitbucket.org:443/owner/repo.git', `https://bitbucket.org/owner/repo/commits/${hash}`],
    ['Azure DevOps https', 'https://org@dev.azure.com/org/My%20Project/_git/repo', `https://dev.azure.com/org/My%20Project/_git/repo/commit/${hash}`],
    ['Azure DevOps https, no project', 'https://dev.azure.com/org/_git/repo', `https://dev.azure.com/org/_git/repo/commit/${hash}`],
    ['Azure DevOps scp-like', 'git@ssh.dev.azure.com:v3/org/project/repo', `https://dev.azure.com/org/project/_git/repo/commit/${hash}`],
    ['Azure DevOps ssh', 'ssh://git@ssh.dev.azure.com/v3/org/project/repo', `https://dev.azure.com/org/project/_git/repo/commit/${hash}`],
    ['Visual Studio Online https', 'https://org.visualstudio.com/DefaultCollection/project/_git/repo', `https://org.visualstudio.com/DefaultCollection/project/_git/repo/commit/${hash}`],
    ['Visual Studio Online https, no project', 'https://org.visualstudio.com/_git/repo', `https://org.visualstudio.com/_git/repo/commit/${hash}`],
    ['Visual Studio Online scp-like', 'org@vs-ssh.visualstudio.com:v3/org/project/repo', `https://org.visualstudio.com/project/_git/repo/commit/${hash}`],
  ])('links %s', (_, remoteUrl, expected) => {
    expect(commitUrlFor(remoteUrl)?.(hash)).toBe(expected);
  });

  it.each([
    ['an unknown host', 'https://git.example.com/owner/repo.git'],
    ['an unknown host, scp-like', 'git@example.com:owner/repo.git'],
    ['a host merely containing github', 'https://mygithub.com/owner/repo.git'],
    ['a local path', '/srv/git/repo.git'],
    ['a file URL', 'file:///srv/git/repo.git'],
    ['a Windows path', 'C:\\git\\repo'],
    ['a GitHub URL without a repository', 'https://github.com/owner'],
    ['a GitHub URL with an extra segment', 'https://github.com/owner/repo/extra'],
    ['a Bitbucket URL with an extra segment', 'git@bitbucket.org:owner/repo/extra.git'],
    ['a GitLab URL without a repository', 'git@gitlab.com:group'],
    ['an Azure DevOps https URL without _git', 'https://dev.azure.com/org/project/repo'],
    ['an Azure DevOps https URL without an organization', 'https://dev.azure.com/_git/repo'],
    ['an Azure DevOps ssh URL of another version', 'git@ssh.dev.azure.com:v4/org/project/repo'],
    ['an unparseable URL', 'https://'],
  ])('has nothing for %s', (_, remoteUrl) => {
    expect(commitUrlFor(remoteUrl)).toBeUndefined();
  });
});
