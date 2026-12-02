import { describe, expect, it } from 'vitest';
import { PendingAction } from '../src/extension/pendingAction';

describe('PendingAction', () => {
  it('hands the held action to its view once', () => {
    const pending = new PendingAction<string>();
    pending.hold('graph', 'reveal');

    expect([pending.take('other'), pending.take('graph'), pending.take('graph')]).toEqual([undefined, 'reveal', undefined]);
  });

  it('drops the action its holder releases', () => {
    const pending = new PendingAction<string>();
    const release = pending.hold('graph', 'reveal');

    release();

    expect(pending.take('graph')).toBeUndefined();
  });

  it('keeps a newer action when the previous holder releases', () => {
    const pending = new PendingAction<string>();
    const release = pending.hold('graph', 'reveal');
    pending.hold('graph', 'search');

    release();

    expect(pending.take('graph')).toBe('search');
  });

  it('drops the action of a view that goes away, and only that view', () => {
    const pending = new PendingAction<string>();
    pending.hold('graph', 'reveal');

    pending.drop('other');
    const kept = pending.take('graph');
    pending.hold('graph', 'reveal');
    pending.drop('graph');

    expect([kept, pending.take('graph')]).toEqual(['reveal', undefined]);
  });
});
