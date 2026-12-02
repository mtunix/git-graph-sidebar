import { describe, expect, it } from 'vitest';
import { badgeModeOf, fileLayoutOf } from '../src/protocol';

describe('fileLayoutOf', () => {
  it.each([
    { name: 'keeps the toggled layout over scm.defaultViewMode', stored: 'list', defaultViewMode: 'tree', expected: 'list' },
    { name: 'follows scm.defaultViewMode until a toggle', stored: undefined, defaultViewMode: 'tree', expected: 'tree' },
    { name: 'ignores a stored value that is no layout', stored: 'grid', defaultViewMode: 'tree', expected: 'tree' },
    { name: 'falls back to list for an unknown scm.defaultViewMode', stored: undefined, defaultViewMode: 'grid', expected: 'list' },
  ])('$name', ({ stored, defaultViewMode, expected }) => {
    expect(fileLayoutOf(stored, defaultViewMode)).toBe(expected);
  });
});

describe('badgeModeOf', () => {
  it.each([
    { setting: 'all', expected: 'all' },
    { setting: 'filter', expected: 'filter' },
    { setting: undefined, expected: 'filter' },
    { setting: 'other', expected: 'filter' },
  ])('reads scm.graph.badges $setting as $expected', ({ setting, expected }) => {
    expect(badgeModeOf(setting)).toBe(expected);
  });
});
