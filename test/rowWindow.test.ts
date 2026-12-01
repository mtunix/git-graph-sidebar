import { describe, expect, it } from 'vitest';
import { revealScrollTop, rowWindow, type RevealAlign, type RowWindow } from '../src/webview/rowWindow';

const ROW = 22;
const VIEWPORT = 5 * ROW;
const OVERSCAN = 2;

describe('rowWindow', () => {
  it.each<[string, number, number, RowWindow]>([
    ['at the top: no overscan above', 0, 100, { start: 0, end: 7, rowsBelow: 95 }],
    ['between rows: both partial rows visible', 5.5 * ROW, 100, { start: 3, end: 13, rowsBelow: 89 }],
    ['at the bottom: no overscan below', 5 * ROW, 10, { start: 3, end: 10, rowsBelow: 0 }],
    ['fewer rows than fit', 0, 3, { start: 0, end: 3, rowsBelow: 0 }],
    ['no rows', 0, 0, { start: 0, end: 0, rowsBelow: 0 }],
    ['scrolled past fewer rows than before', 1000, 3, { start: 1, end: 3, rowsBelow: 0 }],
  ])('%s', (_, scrollTop, rowCount, expected) => {
    expect(rowWindow(scrollTop, VIEWPORT, ROW, rowCount, OVERSCAN)).toEqual(expected);
  });
});

describe('revealScrollTop', () => {
  it.each<[string, number, number, RevealAlign, number]>([
    ['keeps a fully visible row where it is', 3 * ROW, 5, 'centre', 3 * ROW],
    ['keeps the first and last fully visible rows', 3 * ROW, 7, 'centre', 3 * ROW],
    ['centres a row below the viewport', 0, 20, 'centre', 18 * ROW],
    ['centres a row above the viewport', 30 * ROW, 20, 'centre', 18 * ROW],
    ['centres a half-visible row', 3.5 * ROW, 3, 'centre', 1 * ROW],
    ['stops at the top', 30 * ROW, 1, 'centre', 0],
    ['keeps a fully visible row when stepping', 2 * ROW, 4, 'nearest', 2 * ROW],
    ['steps a row above the viewport to the top', 10 * ROW, 3, 'nearest', 3 * ROW],
    ['steps a row partly above the viewport to the top', 3.5 * ROW, 3, 'nearest', 3 * ROW],
    ['steps a row below the viewport to the bottom', 0, 9, 'nearest', 5 * ROW],
    ['steps a row partly below the viewport to the bottom', 0.5 * ROW, 5, 'nearest', ROW],
  ])('%s', (_, scrollTop, index, align, expected) => {
    expect(revealScrollTop(index, scrollTop, VIEWPORT, ROW, align)).toBe(expected);
  });
});
