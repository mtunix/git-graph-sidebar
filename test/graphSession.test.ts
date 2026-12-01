import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GraphSession } from '../src/core/graphSession';
import { GraphColor, PROTOCOL_VERSION, type HostMessage, type RowGraph } from '../src/protocol';
import { FixtureRepo } from './fixture';

const ready = { type: 'ready', protocolVersion: PROTOCOL_VERSION };
const { foreground1: F1, foreground2: F2, foreground3: F3 } = GraphColor;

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
          expect.objectContaining({ hash: third, subject: 'third: with | separators\tand ünïcode' }),
          expect.objectContaining({ hash: second, subject: 'second' }),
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

  describe('lane data', () => {
    async function graphs(): Promise<[string, RowGraph][]> {
      start(200);
      await session.handle(ready);
      const [message] = messages;
      return (message?.rows ?? []).map((row) => [row.hash, row.graph]);
    }

    it('draws a linear history as one lane from the newest commit to the root', async () => {
      const first = await repo.commit('first');
      const second = await repo.commit('second');
      const third = await repo.commit('third');

      expect(await graphs()).toEqual([
        [third, { inputLanes: [], outputLanes: [F1], node: 0, nodeColor: F1, nodeKind: 'node', curves: [{ kind: 'outOfNode', color: F1 }] }],
        [
          second,
          {
            inputLanes: [F1],
            outputLanes: [F1],
            node: 0,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'intoNode', color: F1 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        [first, { inputLanes: [F1], outputLanes: [], node: 0, nodeColor: F1, nodeKind: 'node', curves: [{ kind: 'intoNode', color: F1 }] }],
      ]);
    });

    /** base ← t1 ← t2 on topic and base ← m1 ← m2 on main, committed alternately, then main merges topic. */
    async function interleavedMerge(): Promise<Record<'base' | 't1' | 'm1' | 't2' | 'm2' | 'merge', string>> {
      const base = await repo.commit('base');
      await repo.branch('topic');
      await repo.checkout('topic');
      const t1 = await repo.commit('t1');
      await repo.checkout('main');
      const m1 = await repo.commit('m1');
      await repo.checkout('topic');
      const t2 = await repo.commit('t2');
      await repo.checkout('main');
      const m2 = await repo.commit('m2');
      const merge = await repo.merge('merge', 'topic');
      return { base, t1, m1, t2, m2, merge };
    }

    it('lists commits in topological order, each merged branch together rather than interleaved by date', async () => {
      const { base, t1, m1, t2, m2, merge } = await interleavedMerge();

      expect((await graphs()).map(([hash]) => hash)).toEqual([merge, t2, t1, m2, m1, base]);
    });

    it('draws a merge as a branch curve into a second lane that rejoins the first at the fork point', async () => {
      const { base, t1, m1, t2, m2, merge } = await interleavedMerge();
      const side = (hash: string): [string, RowGraph] => [
        hash,
        {
          inputLanes: [F1, F2],
          outputLanes: [F1, F2],
          node: 1,
          nodeColor: F2,
          nodeKind: 'node',
          curves: [
            { kind: 'lane', from: 0, to: 0, color: F1 },
            { kind: 'intoNode', color: F2 },
            { kind: 'outOfNode', color: F2 },
          ],
        },
      ];
      const main = (hash: string): [string, RowGraph] => [
        hash,
        {
          inputLanes: [F1, F2],
          outputLanes: [F1, F2],
          node: 0,
          nodeColor: F1,
          nodeKind: 'node',
          curves: [
            { kind: 'lane', from: 1, to: 1, color: F2 },
            { kind: 'intoNode', color: F1 },
            { kind: 'outOfNode', color: F1 },
          ],
        },
      ];

      expect(await graphs()).toEqual([
        [
          merge,
          {
            inputLanes: [],
            outputLanes: [F1, F2],
            node: 0,
            nodeColor: F1,
            nodeKind: 'merge',
            curves: [
              { kind: 'branch', to: 1, color: F2 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        side(t2),
        side(t1),
        main(m2),
        main(m1),
        [
          base,
          {
            inputLanes: [F1, F2],
            outputLanes: [],
            node: 0,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F2 },
              { kind: 'intoNode', color: F1 },
            ],
          },
        ],
      ]);
    });

    it('draws an octopus merge with a lane per parent, shifting an outer lane left when an inner one ends', async () => {
      const base = await repo.commit('base');
      await repo.branch('b');
      const m1 = await repo.commit('m1');
      await repo.branch('a');
      await repo.checkout('a');
      const a1 = await repo.commit('a1');
      await repo.checkout('b');
      const b1 = await repo.commit('b1');
      await repo.checkout('main');
      const m2 = await repo.commit('m2');
      const merge = await repo.merge('octopus', 'a', 'b');

      expect(await graphs()).toEqual([
        [
          merge,
          {
            inputLanes: [],
            outputLanes: [F1, F2, F3],
            node: 0,
            nodeColor: F1,
            nodeKind: 'merge',
            curves: [
              { kind: 'branch', to: 1, color: F2 },
              { kind: 'branch', to: 2, color: F3 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        [
          b1,
          {
            inputLanes: [F1, F2, F3],
            outputLanes: [F1, F2, F3],
            node: 2,
            nodeColor: F3,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 0, to: 0, color: F1 },
              { kind: 'lane', from: 1, to: 1, color: F2 },
              { kind: 'intoNode', color: F3 },
              { kind: 'outOfNode', color: F3 },
            ],
          },
        ],
        [
          a1,
          {
            inputLanes: [F1, F2, F3],
            outputLanes: [F1, F2, F3],
            node: 1,
            nodeColor: F2,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 0, to: 0, color: F1 },
              { kind: 'lane', from: 2, to: 2, color: F3 },
              { kind: 'intoNode', color: F2 },
              { kind: 'outOfNode', color: F2 },
            ],
          },
        ],
        [
          m2,
          {
            inputLanes: [F1, F2, F3],
            outputLanes: [F1, F2, F3],
            node: 0,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'lane', from: 1, to: 1, color: F2 },
              { kind: 'lane', from: 2, to: 2, color: F3 },
              { kind: 'intoNode', color: F1 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        [
          m1,
          {
            inputLanes: [F1, F2, F3],
            outputLanes: [F1, F3],
            node: 0,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F2 },
              { kind: 'lane', from: 2, to: 1, color: F3 },
              { kind: 'intoNode', color: F1 },
              { kind: 'outOfNode', color: F1 },
            ],
          },
        ],
        [
          base,
          {
            inputLanes: [F1, F3],
            outputLanes: [],
            node: 0,
            nodeColor: F1,
            nodeKind: 'node',
            curves: [
              { kind: 'merge', from: 1, color: F3 },
              { kind: 'intoNode', color: F1 },
            ],
          },
        ],
      ]);
    });
  });
});
