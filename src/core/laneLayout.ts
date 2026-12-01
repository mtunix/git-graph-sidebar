/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, src/vs/workbench/contrib/scm/browser/scmHistory.ts and
// src/vs/workbench/contrib/scm/common/history.ts. Keep identifiers as upstream to ease later syncs.

import { GraphColor, type GraphCurve, type RowGraph } from '../protocol';

export const SCMIncomingHistoryItemId = 'scm-graph-incoming-changes';
export const SCMOutgoingHistoryItemId = 'scm-graph-outgoing-changes';

export interface ISCMHistoryItemRef {
  readonly id: string;
  readonly name: string;
  readonly revision?: string;
  readonly color?: GraphColor | undefined;
}

export interface ISCMHistoryItem {
  readonly id: string;
  readonly parentIds: readonly string[];
  readonly references?: readonly ISCMHistoryItemRef[] | undefined;
}

export interface ISCMHistoryItemGraphNode {
  readonly id: string;
  readonly color: GraphColor;
}

export interface ISCMHistoryItemViewModel<T extends ISCMHistoryItem = ISCMHistoryItem> {
  readonly historyItem: T;
  readonly inputSwimlanes: ISCMHistoryItemGraphNode[];
  readonly outputSwimlanes: ISCMHistoryItemGraphNode[];
  readonly kind: 'HEAD' | 'node' | 'incoming-changes' | 'outgoing-changes';
}

export const historyItemRefColor = GraphColor.historyItemRef;
export const historyItemRemoteRefColor = GraphColor.historyItemRemoteRef;
export const historyItemBaseRefColor = GraphColor.historyItemBaseRef;

export const colorRegistry: readonly GraphColor[] = [
  GraphColor.foreground1,
  GraphColor.foreground2,
  GraphColor.foreground3,
  GraphColor.foreground4,
  GraphColor.foreground5,
];

function rot(index: number, modulo: number): number {
  return (modulo + (index % modulo)) % modulo;
}

function getLabelColorIdentifier(
  historyItem: ISCMHistoryItem,
  colorMap: ReadonlyMap<string, GraphColor | undefined>,
): GraphColor | undefined {
  if (historyItem.id === SCMIncomingHistoryItemId) {
    return historyItemRemoteRefColor;
  } else if (historyItem.id === SCMOutgoingHistoryItemId) {
    return historyItemRefColor;
  } else {
    for (const ref of historyItem.references ?? []) {
      const colorIdentifier = colorMap.get(ref.id);
      if (colorIdentifier !== undefined) {
        return colorIdentifier;
      }
    }
  }

  return undefined;
}

export interface LaneLayoutOptions {
  readonly colorMap?: ReadonlyMap<string, GraphColor | undefined>;
  readonly currentHistoryItemRef?: ISCMHistoryItemRef | undefined;
  readonly currentHistoryItemRemoteRef?: ISCMHistoryItemRef | undefined;
  readonly currentHistoryItemBaseRef?: ISCMHistoryItemRef | undefined;
  /**
   * Colours a merged-in lane by its parent's refs. Resolve from the repository's refs, not from loaded commits: the
   * parent may sit on a later page, and a miss there makes a page split change colours.
   */
  readonly findHistoryItem?: (id: string) => ISCMHistoryItem | undefined;
  readonly addIncomingChanges?: boolean | undefined;
  readonly addOutgoingChanges?: boolean | undefined;
  /** Of the current ref and its remote ref. */
  readonly mergeBase?: string | undefined;
}

/** The incoming or outgoing changes item; `author` is the remote or current ref's name. */
export interface ChangesHistoryItem extends ISCMHistoryItem {
  readonly author: string;
}

export type ChangesViewModel = ISCMHistoryItemViewModel<ChangesHistoryItem> & {
  readonly kind: 'incoming-changes' | 'outgoing-changes';
};

export type LaneLayoutViewModel<T extends ISCMHistoryItem> = (ISCMHistoryItemViewModel<T> & { readonly kind: 'HEAD' | 'node' }) | ChangesViewModel;

/**
 * `toISCMHistoryItemViewModelArray`'s lane pass and incoming/outgoing changes nodes, resumable: appending pages in order
 * equals one append of all of them.
 */
export class LaneLayout {
  private swimlanes: readonly ISCMHistoryItemGraphNode[] = [];
  private colorIndex = -1;
  private previous: ISCMHistoryItemViewModel | undefined;

  constructor(private readonly options: LaneLayoutOptions = {}) {}

  /** `historyItems` continue the previous append in topological order, newest first. */
  append<T extends ISCMHistoryItem>(historyItems: readonly T[]): LaneLayoutViewModel<T>[] {
    const {
      colorMap = new Map<string, GraphColor | undefined>(),
      currentHistoryItemRef,
      currentHistoryItemRemoteRef,
      currentHistoryItemBaseRef,
      findHistoryItem,
    } = this.options;
    const viewModels: LaneLayoutViewModel<T>[] = [];

    for (const historyItem of historyItems) {
      const kind: 'HEAD' | 'node' = historyItem.id === currentHistoryItemRef?.revision ? 'HEAD' : 'node';
      const inputSwimlanes = this.swimlanes.map((i) => ({ ...i }));
      const outputSwimlanes: ISCMHistoryItemGraphNode[] = [];

      let firstParentAdded = false;

      // Add first parent to the output
      const firstParentId = historyItem.parentIds[0];
      if (firstParentId !== undefined) {
        for (const node of inputSwimlanes) {
          if (node.id === historyItem.id) {
            if (!firstParentAdded) {
              outputSwimlanes.push({
                id: firstParentId,
                color: getLabelColorIdentifier(historyItem, colorMap) ?? node.color,
              });
              firstParentAdded = true;
            }

            continue;
          }

          outputSwimlanes.push({ ...node });
        }
      }

      // Add unprocessed parent(s) to the output
      for (const [i, parentId] of historyItem.parentIds.entries()) {
        if (i === 0 && firstParentAdded) {
          continue;
        }
        // Color index (label -> next color)
        let colorIdentifier: GraphColor | undefined;

        if (i === 0) {
          colorIdentifier = getLabelColorIdentifier(historyItem, colorMap);
        } else {
          const historyItemParent = findHistoryItem?.(parentId);
          colorIdentifier = historyItemParent ? getLabelColorIdentifier(historyItemParent, colorMap) : undefined;
        }

        if (colorIdentifier === undefined) {
          this.colorIndex = rot(this.colorIndex + 1, colorRegistry.length);
          colorIdentifier = colorRegistry[this.colorIndex] ?? GraphColor.foreground1;
        }

        outputSwimlanes.push({
          id: parentId,
          color: colorIdentifier,
        });
      }

      // Add colors to references
      const references = (historyItem.references ?? []).map((ref) => {
        let color = colorMap.get(ref.id);
        if (colorMap.has(ref.id) && color === undefined) {
          // Find the history item in the input swimlanes
          const inputIndex = inputSwimlanes.findIndex((node) => node.id === historyItem.id);

          // Circle index - use the input swimlane index if present, otherwise add it to the end
          const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;

          // Circle color - use the output swimlane color if present, otherwise the input swimlane color
          color = outputSwimlanes[circleIndex]?.color ?? inputSwimlanes[circleIndex]?.color ?? historyItemRefColor;
        }

        return color === undefined ? ref : { ...ref, color };
      });

      // Sort references
      references.sort((ref1, ref2) =>
        compareHistoryItemRefs(ref1, ref2, currentHistoryItemRef, currentHistoryItemRemoteRef, currentHistoryItemBaseRef),
      );

      const incomingChanges = this.incomingChanges(historyItem.id);
      if (incomingChanges !== undefined) {
        viewModels.push(incomingChanges);
      }
      const viewModel = { historyItem: { ...historyItem, references }, kind, inputSwimlanes, outputSwimlanes };
      const outgoingChanges = kind === 'HEAD' ? this.outgoingChanges(viewModel) : undefined;
      if (outgoingChanges !== undefined) {
        viewModels.push(outgoingChanges);
      }
      viewModels.push(viewModel);
      this.previous = viewModel;
      this.swimlanes = outputSwimlanes;
    }

    return viewModels;
  }

  /** The incoming changes node, directly above the merge base; renames the incoming swimlanes of the item above. */
  private incomingChanges(historyItemId: string): ChangesViewModel | undefined {
    const { currentHistoryItemRef, currentHistoryItemRemoteRef, addIncomingChanges, mergeBase } = this.options;
    if (
      !addIncomingChanges ||
      !mergeBase ||
      historyItemId !== mergeBase ||
      currentHistoryItemRemoteRef === undefined ||
      currentHistoryItemRef?.revision === currentHistoryItemRemoteRef.revision ||
      currentHistoryItemRemoteRef.revision === mergeBase
    ) {
      return undefined;
    }

    // A lane leaves the swimlanes only at its own item, so the item above the merge base is the last one leading to it.
    const before = this.previous;
    if (before === undefined || !before.outputSwimlanes.some((node) => node.id === mergeBase)) {
      return undefined;
    }

    // There is a known edge case in which the incoming changes have already
    // been merged. For this scenario, we will not be showing the incoming
    // changes history item. https://github.com/microsoft/vscode/issues/276064
    if (before.historyItem.parentIds.length === 2 && before.historyItem.parentIds.includes(mergeBase)) {
      return undefined;
    }

    // Before the rename below: `this.swimlanes` is `before.outputSwimlanes`.
    const outputSwimlanes = this.swimlanes.map((i) => ({ ...i }));

    // Update the before node so that the incoming and outgoing swimlanes
    // point to the `incoming-changes` node instead of the merge base
    const toIncoming = (node: ISCMHistoryItemGraphNode): ISCMHistoryItemGraphNode =>
      node.id === mergeBase && node.color === historyItemRemoteRefColor ? { ...node, id: SCMIncomingHistoryItemId } : node;
    for (const swimlanes of [before.inputSwimlanes, before.outputSwimlanes]) {
      swimlanes.splice(0, swimlanes.length, ...swimlanes.map(toIncoming));
    }

    return {
      historyItem: { id: SCMIncomingHistoryItemId, parentIds: [mergeBase], author: currentHistoryItemRemoteRef.name },
      kind: 'incoming-changes',
      inputSwimlanes: before.outputSwimlanes.map((i) => ({ ...i })),
      outputSwimlanes,
    };
  }

  /** The outgoing changes node, directly above `current`; adds the lane from it to `current`'s input swimlanes. */
  private outgoingChanges(current: ISCMHistoryItemViewModel): ChangesViewModel | undefined {
    const { currentHistoryItemRef, currentHistoryItemRemoteRef, addOutgoingChanges, mergeBase } = this.options;
    const currentRevision = currentHistoryItemRef?.revision;
    if (
      !addOutgoingChanges ||
      !mergeBase ||
      currentHistoryItemRef === undefined ||
      !currentRevision ||
      currentRevision === currentHistoryItemRemoteRef?.revision ||
      currentRevision === mergeBase
    ) {
      return undefined;
    }

    // Copy the input swimlanes from the current history item ref
    const inputSwimlanes = current.inputSwimlanes.slice(0);

    // Copy the input swimlanes and add the current history item ref
    const outputSwimlanes = inputSwimlanes.slice(0).concat({
      id: currentRevision,
      color: historyItemRefColor,
    });

    // Update the input swimlane for the current history item
    // ref so that it connects with the outgoing changes node
    current.inputSwimlanes.push({
      id: currentRevision,
      color: historyItemRefColor,
    });

    return {
      historyItem: { id: SCMOutgoingHistoryItemId, parentIds: [currentRevision], author: currentHistoryItemRef.name },
      kind: 'outgoing-changes',
      inputSwimlanes,
      outputSwimlanes,
    };
  }
}

export function toISCMHistoryItemViewModelArray(
  historyItems: readonly ISCMHistoryItem[],
  colorMap = new Map<string, GraphColor | undefined>(),
  currentHistoryItemRef?: ISCMHistoryItemRef,
  currentHistoryItemRemoteRef?: ISCMHistoryItemRef,
  currentHistoryItemBaseRef?: ISCMHistoryItemRef,
  addIncomingChanges?: boolean,
  addOutgoingChanges?: boolean,
  mergeBase?: string,
): ISCMHistoryItemViewModel[] {
  const historyItemsById = new Map(historyItems.map((historyItem) => [historyItem.id, historyItem]));
  return new LaneLayout({
    colorMap,
    currentHistoryItemRef,
    currentHistoryItemRemoteRef,
    currentHistoryItemBaseRef,
    findHistoryItem: (id) => historyItemsById.get(id),
    addIncomingChanges,
    addOutgoingChanges,
    mergeBase,
  }).append(historyItems);
}

export function compareHistoryItemRefs(
  ref1: ISCMHistoryItemRef,
  ref2: ISCMHistoryItemRef,
  currentHistoryItemRef?: ISCMHistoryItemRef,
  currentHistoryItemRemoteRef?: ISCMHistoryItemRef,
  currentHistoryItemBaseRef?: ISCMHistoryItemRef,
): number {
  const getHistoryItemRefOrder = (ref: ISCMHistoryItemRef): number => {
    if (ref.id === currentHistoryItemRef?.id) {
      return 1;
    } else if (ref.id === currentHistoryItemRemoteRef?.id) {
      return 2;
    } else if (ref.id === currentHistoryItemBaseRef?.id) {
      return 3;
    } else if (ref.color !== undefined) {
      return 4;
    }

    return 99;
  };

  // Assign order (current > remote > base > color)
  const ref1Order = getHistoryItemRefOrder(ref1);
  const ref2Order = getHistoryItemRefOrder(ref2);

  return ref1Order - ref2Order;
}

/** The SVG paths and node of `renderSCMHistoryItemGraph`, as data. */
export function toRowGraph(historyItemViewModel: ISCMHistoryItemViewModel): RowGraph {
  const { historyItem, inputSwimlanes, outputSwimlanes } = historyItemViewModel;

  // Find the history item in the input swimlanes
  const inputIndex = inputSwimlanes.findIndex((node) => node.id === historyItem.id);

  // Circle index - use the input swimlane index if present, otherwise add it to the end
  const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;

  // Circle color - use the output swimlane color if present, otherwise the input swimlane color
  const circleColor = outputSwimlanes[circleIndex]?.color ?? inputSwimlanes[circleIndex]?.color ?? historyItemRefColor;

  const curves: GraphCurve[] = [];
  let outputSwimlaneIndex = 0;
  inputSwimlanes.forEach((node, index) => {
    if (node.id === historyItem.id) {
      if (index !== circleIndex) {
        curves.push({ kind: 'merge', from: index, color: node.color });
      } else {
        outputSwimlaneIndex++;
      }
    } else if (outputSwimlanes[outputSwimlaneIndex]?.id === node.id) {
      curves.push({ kind: 'lane', from: index, to: outputSwimlaneIndex, color: node.color });
      outputSwimlaneIndex++;
    }
  });

  // Add remaining parent(s)
  for (const parentId of historyItem.parentIds.slice(1)) {
    const parentOutputIndex = outputSwimlanes.findLastIndex((node) => node.id === parentId);
    const parent = outputSwimlanes[parentOutputIndex];
    if (parent !== undefined) {
      curves.push({ kind: 'branch', to: parentOutputIndex, color: parent.color });
    }
  }

  const input = inputSwimlanes[inputIndex];
  if (input !== undefined) {
    curves.push({ kind: 'intoNode', color: input.color });
  }
  if (historyItem.parentIds.length > 0) {
    curves.push({ kind: 'outOfNode', color: circleColor });
  }

  const kind = historyItemViewModel.kind;
  return {
    inputLanes: inputSwimlanes.map((node) => node.color),
    outputLanes: outputSwimlanes.map((node) => node.color),
    node: circleIndex,
    nodeColor: circleColor,
    nodeKind: kind === 'node' && historyItem.parentIds.length > 1 ? 'merge' : kind,
    curves,
  };
}
