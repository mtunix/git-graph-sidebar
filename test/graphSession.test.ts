import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GraphSession } from '../src/core/graphSession';
import { PROTOCOL_VERSION, type HostMessage } from '../src/protocol';
import { FixtureRepo } from './fixture';

const ready = { type: 'ready', protocolVersion: PROTOCOL_VERSION };

describe('GraphSession', () => {
  let repo: FixtureRepo;
  let session: GraphSession;
  let messages: HostMessage[];

  function start(pageSize: number): void {
    messages = [];
    session = new GraphSession({ repositoryRoot: repo.path, gitPath: 'git', pageSize }, (message) => messages.push(message));
  }

  beforeEach(async () => {
    repo = await FixtureRepo.create();
  });
  afterEach(async () => {
    session.dispose();
    await repo.dispose();
  });

  it('answers ready with the first page of HEAD history, newest first', async () => {
    await repo.commit('first');
    const second = await repo.commit('second');
    const third = await repo.commit('third: with | separators\tand ünïcode');
    start(2);

    await session.handle(ready);

    expect(messages).toEqual([
      {
        type: 'rows',
        rows: [
          { hash: third, subject: 'third: with | separators\tand ünïcode' },
          { hash: second, subject: 'second' },
        ],
      },
    ]);
  });

  it('posts nothing for a load cancelled by dispose', async () => {
    await repo.commit('only');
    start(200);

    const loading = session.handle(ready);
    session.dispose();
    await loading;

    expect(messages).toEqual([]);
  });

  it('rejects with the exit code when git fails', async () => {
    start(200);

    await expect(session.handle(ready)).rejects.toThrow(/^git log exited with code 128: /);
    expect(messages).toEqual([]);
  });

  it.each([
    ['a ready from another protocol version', { type: 'ready', protocolVersion: PROTOCOL_VERSION + 1 }],
    ['an unknown message type', { type: 'unknown', protocolVersion: PROTOCOL_VERSION }],
    ['null', null],
  ])('rejects %s', async (_, message) => {
    await repo.commit('only');
    start(200);

    await expect(session.handle(message)).rejects.toThrow('Unsupported webview message');
    expect(messages).toEqual([]);
  });
});
