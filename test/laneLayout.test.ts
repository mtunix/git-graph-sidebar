/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, src/vs/workbench/contrib/scm/test/browser/scmHistory.test.ts.

import { describe, expect, it as test } from 'vitest';
import type { GraphColor } from '../src/protocol';
import {
  colorRegistry,
  historyItemBaseRefColor,
  historyItemRefColor,
  historyItemRemoteRefColor,
  SCMIncomingHistoryItemId,
  toISCMHistoryItemViewModelArray,
  type ISCMHistoryItem,
  type ISCMHistoryItemRef,
} from '../src/core/laneLayout';

function toSCMHistoryItem(id: string, parentIds: string[], references?: ISCMHistoryItemRef[]): ISCMHistoryItem {
  return { id, parentIds, references } satisfies ISCMHistoryItem;
}

describe('toISCMHistoryItemViewModelArray', () => {

  test('empty graph', () => {
    const viewModels = toISCMHistoryItemViewModelArray([]);

    expect(viewModels.length).toBe(0);
  });


  /**
   *  * a
   */

  test('single commit', () => {
    const models = [
      toSCMHistoryItem('a', []),
    ];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(1);

    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);
    expect(viewModels[0]?.outputSwimlanes.length).toBe(0);
  });

  /**
   *  * a(b)
   *  * b(c)
   *  * c(d)
   *  * d(e)
   *  * e
   */
  test('linear graph', () => {
    const models = [
      toSCMHistoryItem('a', ['b']),
      toSCMHistoryItem('b', ['c']),
      toSCMHistoryItem('c', ['d']),
      toSCMHistoryItem('d', ['e']),
      toSCMHistoryItem('e', []),
    ];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(5);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node b
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node c
    expect(viewModels[2]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node d
    expect(viewModels[3]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node e
    expect(viewModels[4]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(0);
  });

  /**
   *  * a(b)
   *  *   b(c,d)
   *  |\
   *  | * d(c)
   *  |/
   *  * c(e)
   *  * e(f)
   */
  test('merge commit (single commit in topic branch)', () => {
    const models = [
      toSCMHistoryItem('a', ['b']),
      toSCMHistoryItem('b', ['c', 'd']),
      toSCMHistoryItem('d', ['c']),
      toSCMHistoryItem('c', ['e']),
      toSCMHistoryItem('e', ['f']),
    ];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(5);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node b
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[1]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node d
    expect(viewModels[2]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node c
    expect(viewModels[3]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);

    // node e
    expect(viewModels[4]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
  });

  /**
   *  * a(b,c)
   *  |\
   *  | * c(d)
   *  * | b(e)
   *  * | e(f)
   *  * | f(d)
   *  |/
   *  * d(g)
   */
  test('merge commit (multiple commits in topic branch)', () => {
    const models = [
      toSCMHistoryItem('a', ['b', 'c']),
      toSCMHistoryItem('c', ['d']),
      toSCMHistoryItem('b', ['e']),
      toSCMHistoryItem('e', ['f']),
      toSCMHistoryItem('f', ['d']),
      toSCMHistoryItem('d', ['g']),
    ];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(6);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[0]?.outputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[0]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node c
    expect(viewModels[1]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.inputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[1]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[1]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node b
    expect(viewModels[2]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node e
    expect(viewModels[3]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node f
    expect(viewModels[4]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node d
    expect(viewModels[5]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
  });

  /**
   *   * a(b,c)
   *   |\
   *   | * c(b)
   *   |/
   *   * b(d,e)
   *   |\
   *   | * e(f)
   *   | * f(g)
   *   * | d(h)
   */
  test('create brach from merge commit', () => {
    const models = [
      toSCMHistoryItem('a', ['b', 'c']),
      toSCMHistoryItem('c', ['b']),
      toSCMHistoryItem('b', ['d', 'e']),
      toSCMHistoryItem('e', ['f']),
      toSCMHistoryItem('f', ['g']),
      toSCMHistoryItem('d', ['h']),
    ];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(6);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[0]?.outputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[0]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node c
    expect(viewModels[1]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.inputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[1]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.outputSwimlanes[1]?.id).toBe('b');
    expect(viewModels[1]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node b
    expect(viewModels[2]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.inputSwimlanes[1]?.id).toBe('b');
    expect(viewModels[2]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    // node e
    expect(viewModels[3]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('f');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    // node f
    expect(viewModels[4]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('f');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    // node d
    expect(viewModels[5]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(colorRegistry[2]);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('h');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[5]?.outputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[1]?.color).toBe(colorRegistry[2]);
  });


  /**
   *   * a(b,c)
   *   |\
   *   | * c(d)
   *   * | b(e,f)
   *   |\|
   *   | |\
   *   | | * f(g)
   *   * | | e(g)
   *   | * | d(g)
   *   |/ /
   *   | /
   *   |/
   *   * g(h)
   */
  test('create multiple branches from a commit', () => {
    const models = [
      toSCMHistoryItem('a', ['b', 'c']),
      toSCMHistoryItem('c', ['d']),
      toSCMHistoryItem('b', ['e', 'f']),
      toSCMHistoryItem('f', ['g']),
      toSCMHistoryItem('e', ['g']),
      toSCMHistoryItem('d', ['g']),
      toSCMHistoryItem('g', ['h']),
    ] satisfies ISCMHistoryItem[];

    const viewModels = toISCMHistoryItemViewModelArray(models);

    expect(viewModels.length).toBe(7);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[0]?.outputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[0]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node c
    expect(viewModels[1]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.inputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[1]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[1]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[1]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    // node b
    expect(viewModels[2]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(3);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[2]?.outputSwimlanes[2]?.id).toBe('f');
    expect(viewModels[2]?.outputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    // node f
    expect(viewModels[3]?.inputSwimlanes.length).toBe(3);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[3]?.inputSwimlanes[2]?.id).toBe('f');
    expect(viewModels[3]?.inputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(3);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[3]?.outputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[3]?.outputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    // node e
    expect(viewModels[4]?.inputSwimlanes.length).toBe(3);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[4]?.inputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[4]?.inputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(3);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[4]?.outputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[4]?.outputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    // node d
    expect(viewModels[5]?.inputSwimlanes.length).toBe(3);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[5]?.inputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[5]?.inputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(3);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[5]?.outputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[5]?.outputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    // node g
    expect(viewModels[6]?.inputSwimlanes.length).toBe(3);
    expect(viewModels[6]?.inputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[6]?.inputSwimlanes[0]?.color).toBe(colorRegistry[0]);
    expect(viewModels[6]?.inputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[6]?.inputSwimlanes[1]?.color).toBe(colorRegistry[1]);
    expect(viewModels[6]?.inputSwimlanes[2]?.id).toBe('g');
    expect(viewModels[6]?.inputSwimlanes[2]?.color).toBe(colorRegistry[2]);

    expect(viewModels[6]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[6]?.outputSwimlanes[0]?.id).toBe('h');
    expect(viewModels[6]?.outputSwimlanes[0]?.color).toBe(colorRegistry[0]);
  });

  /**
   *   * a(b) [topic]
   *   * b(c)
   *   * c(d) [origin/topic]
   *   * d(e)
   *   * e(f,g)
   *   |\
   *   | * g(h) [origin/main]
   */
  test('graph with color map', () => {
    const models = [
      toSCMHistoryItem('a', ['b'], [{ id: 'topic', name: 'topic' }]),
      toSCMHistoryItem('b', ['c']),
      toSCMHistoryItem('c', ['d'], [{ id: 'origin/topic', name: 'origin/topic' }]),
      toSCMHistoryItem('d', ['e']),
      toSCMHistoryItem('e', ['f', 'g']),
      toSCMHistoryItem('g', ['h'], [{ id: 'origin/main', name: 'origin/main' }])
    ];

    const colorMap = new Map<string, GraphColor>([
      ['topic', historyItemRefColor],
      ['origin/topic', historyItemRemoteRefColor],
      ['origin/main', historyItemBaseRefColor],
    ]);

    const viewModels = toISCMHistoryItemViewModelArray(models, colorMap);

    expect(viewModels.length).toBe(6);

    // node a
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node b
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node c
    expect(viewModels[2]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // node d
    expect(viewModels[3]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // node e
    expect(viewModels[4]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(historyItemBaseRefColor);

    // node g
    expect(viewModels[5]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe('g');
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(historyItemBaseRefColor);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[5]?.outputSwimlanes[1]?.id).toBe('h');
    expect(viewModels[5]?.outputSwimlanes[1]?.color).toBe(historyItemBaseRefColor);
  });

  /**
   *   * a(b) [origin/main]
   *   * b(e)
   *   | * c(d) [main]
   *   | * d(e)
   *   |/
   *   * e(f)
   *   * f(g)
  */
  test('graph with incoming/outgoing changes (remote ref first)', () => {
    const models = [
      toSCMHistoryItem('a', ['b'], [{ id: 'origin/main', name: 'origin/main' }]),
      toSCMHistoryItem('b', ['e']),
      toSCMHistoryItem('c', ['d'], [{ id: 'main', name: 'main' }]),
      toSCMHistoryItem('d', ['e']),
      toSCMHistoryItem('e', ['f']),
      toSCMHistoryItem('f', ['g']),
    ] satisfies ISCMHistoryItem[];

    const colorMap = new Map<string, GraphColor>([
      ['origin/main', historyItemRemoteRefColor],
      ['main', historyItemRefColor]
    ]);

    const viewModels = toISCMHistoryItemViewModelArray(
      models,
      colorMap,
      { id: 'main', name: 'main', revision: 'c' },
      { id: 'origin/main', name: 'origin/main', revision: 'a' },
      undefined,
      true,
      true,
      'e'
    );

    expect(viewModels.length).toBe(8);

    // node a
    expect(viewModels[0]?.kind).toBe('node');
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // node b
    expect(viewModels[1]?.kind).toBe('node');
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // outgoing changes node
    expect(viewModels[2]?.kind).toBe('outgoing-changes');
    expect(viewModels[2]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(historyItemRefColor);

    // node c
    expect(viewModels[3]?.kind).toBe('HEAD');
    expect(viewModels[3]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('c');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(historyItemRefColor);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(historyItemRefColor);

    // node d
    expect(viewModels[4]?.kind).toBe('node');
    expect(viewModels[4]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe(SCMIncomingHistoryItemId);
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(historyItemRefColor);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe(SCMIncomingHistoryItemId);
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(historyItemRefColor);

    // incoming changes node
    expect(viewModels[5]?.kind).toBe('incoming-changes');
    expect(viewModels[5]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe(SCMIncomingHistoryItemId);
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(historyItemRefColor);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[5]?.outputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[5]?.outputSwimlanes[1]?.color).toBe(historyItemRefColor);

    // node e
    expect(viewModels[6]?.kind).toBe('node');
    expect(viewModels[6]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[6]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[6]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[6]?.inputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[6]?.inputSwimlanes[1]?.color).toBe(historyItemRefColor);

    expect(viewModels[6]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[6]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[6]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // node f
    expect(viewModels[7]?.kind).toBe('node');
    expect(viewModels[7]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[7]?.inputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[7]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[7]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[7]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[7]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
  });

  /**
   *   * a(b) [main]
   *   * b(e)
   *   | * c(d) [origin/main]
   *   | * d(e)
   *   |/
   *   * e(f)
   *   * f(g)
  */
  test('graph with incoming/outgoing changes (local ref first)', () => {
    const models = [
      toSCMHistoryItem('a', ['b'], [{ id: 'main', name: 'main' }]),
      toSCMHistoryItem('b', ['e']),
      toSCMHistoryItem('c', ['d'], [{ id: 'origin/main', name: 'origin/main' }]),
      toSCMHistoryItem('d', ['e']),
      toSCMHistoryItem('e', ['f']),
      toSCMHistoryItem('f', ['g']),
    ] satisfies ISCMHistoryItem[];

    const colorMap = new Map<string, GraphColor>([
      ['origin/main', historyItemRemoteRefColor],
      ['main', historyItemRefColor]
    ]);

    const viewModels = toISCMHistoryItemViewModelArray(
      models,
      colorMap,
      { id: 'main', name: 'main', revision: 'a' },
      { id: 'origin/main', name: 'origin/main', revision: 'c' },
      undefined,
      true,
      true,
      'e'
    );

    expect(viewModels.length).toBe(8);

    // outgoing changes node
    expect(viewModels[0]?.kind).toBe('outgoing-changes');
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('a');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node a
    expect(viewModels[1]?.kind).toBe('HEAD');
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.id).toBe('a');
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node b
    expect(viewModels[2]?.kind).toBe('node');
    expect(viewModels[2]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node c
    expect(viewModels[3]?.kind).toBe('node');
    expect(viewModels[3]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    // node d
    expect(viewModels[4]?.kind).toBe('node');
    expect(viewModels[4]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[4]?.outputSwimlanes[1]?.id).toBe(SCMIncomingHistoryItemId);
    expect(viewModels[4]?.outputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    // incoming changes node
    expect(viewModels[5]?.kind).toBe('incoming-changes');
    expect(viewModels[5]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[5]?.inputSwimlanes[1]?.id).toBe(SCMIncomingHistoryItemId);
    expect(viewModels[5]?.inputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[5]?.outputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[5]?.outputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    // node e
    expect(viewModels[6]?.kind).toBe('node');
    expect(viewModels[6]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[6]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[6]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[6]?.inputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[6]?.inputSwimlanes[1]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[6]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[6]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[6]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node f
    expect(viewModels[7]?.kind).toBe('node');
    expect(viewModels[7]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[7]?.inputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[7]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[7]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[7]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[7]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
  });

  /**
   *   * a(b) [origin/main]
   *   * b(c,d)
   *   |\
   *   | * c(e) [main]
   *   * | d(e)
   *  |/
   *   * e(f)
   *   * f(g)
  */
  test('graph with merged incoming changes', () => {
    const models = [
      toSCMHistoryItem('a', ['b'], [{ id: 'origin/main', name: 'origin/main' }]),
      toSCMHistoryItem('b', ['c', 'd']),
      toSCMHistoryItem('c', ['e'], [{ id: 'main', name: 'main' }]),
      toSCMHistoryItem('d', ['e']),
      toSCMHistoryItem('e', ['f']),
      toSCMHistoryItem('f', ['g']),
    ] satisfies ISCMHistoryItem[];

    const colorMap = new Map<string, GraphColor>([
      ['origin/main', historyItemRemoteRefColor],
      ['main', historyItemRefColor]
    ]);

    const viewModels = toISCMHistoryItemViewModelArray(
      models,
      colorMap,
      { id: 'main', name: 'main', revision: 'c' },
      { id: 'origin/main', name: 'origin/main', revision: 'a' },
      undefined,
      true,
      true,
      'c'
    );

    expect(viewModels.length).toBe(6);

    // node a
    expect(viewModels[0]?.kind).toBe('node');
    expect(viewModels[0]?.inputSwimlanes.length).toBe(0);

    expect(viewModels[0]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[0]?.outputSwimlanes[0]?.id).toBe('b');
    expect(viewModels[0]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    // node b
    expect(viewModels[1]?.kind).toBe('node');
    expect(viewModels[1]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[1]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);

    expect(viewModels[1]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[1]?.outputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[1]?.outputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[1]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[1]?.outputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    // node c
    expect(viewModels[2]?.kind).toBe('HEAD');
    expect(viewModels[2]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.inputSwimlanes[0]?.id).toBe('c');
    expect(viewModels[2]?.inputSwimlanes[0]?.color).toBe(historyItemRemoteRefColor);
    expect(viewModels[2]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.inputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    expect(viewModels[2]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[2]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[2]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[2]?.outputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[2]?.outputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    // node d
    expect(viewModels[3]?.kind).toBe('node');
    expect(viewModels[3]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[3]?.inputSwimlanes[1]?.id).toBe('d');
    expect(viewModels[3]?.inputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    expect(viewModels[3]?.outputSwimlanes.length).toBe(2);
    expect(viewModels[3]?.outputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[3]?.outputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[3]?.outputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    // node e
    expect(viewModels[4]?.kind).toBe('node');
    expect(viewModels[4]?.inputSwimlanes.length).toBe(2);
    expect(viewModels[4]?.inputSwimlanes[0]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);
    expect(viewModels[4]?.inputSwimlanes[1]?.id).toBe('e');
    expect(viewModels[4]?.inputSwimlanes[1]?.color).toBe(colorRegistry[0]);

    expect(viewModels[4]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[4]?.outputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[4]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);

    // node f
    expect(viewModels[5]?.kind).toBe('node');
    expect(viewModels[5]?.inputSwimlanes.length).toBe(1);
    expect(viewModels[5]?.inputSwimlanes[0]?.id).toBe('f');
    expect(viewModels[5]?.inputSwimlanes[0]?.color).toBe(historyItemRefColor);

    expect(viewModels[5]?.outputSwimlanes.length).toBe(1);
    expect(viewModels[5]?.outputSwimlanes[0]?.id).toBe('g');
    expect(viewModels[5]?.outputSwimlanes[0]?.color).toBe(historyItemRefColor);
  });
});
