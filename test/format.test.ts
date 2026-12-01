import { describe, expect, it } from 'vitest';
import { fillPlaceholders, relativeTime } from '../src/webview/format';

const NOW = Date.parse('2024-06-15T12:00:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('relativeTime', () => {
  it.each([
    ['59 s ago', -59 * SECOND, -59, 'second'],
    ['1 min ago', -60 * SECOND, -1, 'minute'],
    ['59.9 min ago, rounded down', -(60 * MINUTE - 1), -59, 'minute'],
    ['1 h ago', -HOUR, -1, 'hour'],
    ['23 h ago', -23 * HOUR, -23, 'hour'],
    ['1 day ago', -DAY, -1, 'day'],
    ['6 days ago', -6 * DAY, -6, 'day'],
    ['7 days ago as a week', -7 * DAY, -1, 'week'],
    ['29 days ago', -29 * DAY, -4, 'week'],
    ['30 days ago as a month', -30 * DAY, -1, 'month'],
    ['364 days ago, below a year', -364 * DAY, -11, 'month'],
    ['365 days ago as a year', -365 * DAY, -1, 'year'],
    ['3 years ago', -3 * 365 * DAY, -3, 'year'],
    ['a clock ahead: 2 h from now', 2 * HOUR, 2, 'hour'],
  ] as const)('%s', (_, offset, value, unit) => {
    expect(relativeTime(NOW + offset, NOW)).toEqual({ value, unit });
  });
});

describe('fillPlaceholders', () => {
  it('replaces each index with its argument', () => {
    expect(fillPlaceholders('{1} of {0}, {1}', [3, 'x'])).toBe('x of 3, x');
  });

  it('keeps a placeholder without an argument', () => {
    expect(fillPlaceholders('{0} and {1}', [3])).toBe('3 and {1}');
  });
});
