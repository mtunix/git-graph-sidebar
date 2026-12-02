import { describe, expect, it } from 'vitest';
import { RepositorySelection } from '../src/core/repositorySelection';

type Event = readonly ['opened' | 'closed' | 'follow' | 'switchTo', string] | readonly ['pick', string | undefined];

function run(events: readonly Event[]): RepositorySelection {
  const selection = new RepositorySelection();
  for (const [kind, root] of events) {
    if (kind === 'pick') {
      selection.pick(root);
    } else {
      selection[kind](root);
    }
  }
  return selection;
}

describe('RepositorySelection', () => {
  it.each<[string, readonly Event[], string | undefined]>([
    ['nothing while no repository is open', [], undefined],
    ['the first opened repository until one is followed', [['opened', '/a'], ['opened', '/b']], '/a'],
    ['the followed repository', [['opened', '/a'], ['opened', '/b'], ['follow', '/b']], '/b'],
    ['the last followed repository', [['opened', '/a'], ['opened', '/b'], ['follow', '/b'], ['follow', '/a']], '/a'],
    ['no repository that is not open', [['opened', '/a'], ['follow', '/b'], ['opened', '/b']], '/a'],
    ['the first opened repository once the followed one closes', [['opened', '/a'], ['opened', '/b'], ['follow', '/b'], ['closed', '/b']], '/a'],
    ['the next opened repository once the first one closes', [['opened', '/a'], ['opened', '/b'], ['closed', '/a']], '/b'],
    ['the picked repository over the followed one', [['opened', '/a'], ['opened', '/b'], ['pick', '/b'], ['follow', '/a']], '/b'],
    ['the followed repository again for Auto', [['opened', '/a'], ['opened', '/b'], ['pick', '/b'], ['follow', '/a'], ['pick', undefined]], '/a'],
    ['the followed repository once the picked one closes', [['opened', '/a'], ['opened', '/b'], ['opened', '/c'], ['follow', '/c'], ['pick', '/b'], ['closed', '/b']], '/c'],
    ['no picked repository that is not open', [['opened', '/a'], ['pick', '/b'], ['opened', '/b']], '/a'],
    ['the repository switched to over the picked one', [['opened', '/a'], ['opened', '/b'], ['pick', '/a'], ['switchTo', '/b']], '/b'],
    ['the followed repository after a switch in Auto', [['opened', '/a'], ['opened', '/b'], ['switchTo', '/b'], ['follow', '/a']], '/a'],
  ])('shows %s', (_, events, current) => {
    expect(run(events).current).toBe(current);
  });

  it('lists open repositories in opening order, each once', () => {
    expect(run([['opened', '/b'], ['opened', '/a'], ['opened', '/b'], ['opened', '/c'], ['closed', '/a']]).roots).toEqual(['/b', '/c']);
  });

  it('forgets a pick when its repository closes', () => {
    expect(run([['opened', '/a'], ['pick', '/a'], ['closed', '/a'], ['opened', '/a']]).picked).toBeUndefined();
  });
});
