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
}

/** `toISCMHistoryItemViewModelArray`'s lane pass, resumable: appending pages in order equals one append of all of them. */
export class LaneLayout {
  private swimlanes: readonly ISCMHistoryItemGraphNode[] = [];
  private colorIndex = -1;

  constructor(private readonly options: LaneLayoutOptions = {}) {}

  /** `historyItems` continue the previous append in topological order, newest first. */
  append<T extends ISCMHistoryItem>(historyItems: readonly T[]): ISCMHistoryItemViewModel<T>[] {
    const {
      colorMap = new Map<string, GraphColor | undefined>(),
      currentHistoryItemRef,
      currentHistoryItemRemoteRef,
      currentHistoryItemBaseRef,
      findHistoryItem,
    } = this.options;
    const viewModels: ISCMHistoryItemViewModel<T>[] = [];

    for (const historyItem of historyItems) {
      const kind = historyItem.id === currentHistoryItemRef?.revision ? 'HEAD' : 'node';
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

      viewModels.push({ historyItem: { ...historyItem, references }, kind, inputSwimlanes, outputSwimlanes });
      this.swimlanes = outputSwimlanes;
    }

    return viewModels;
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
  const viewModels = new LaneLayout({
    colorMap,
    currentHistoryItemRef,
    currentHistoryItemRemoteRef,
    currentHistoryItemBaseRef,
    findHistoryItem: (id) => historyItemsById.get(id),
  }).append(historyItems);

  // Add incoming/outgoing changes history item view models. While working
  // with the view models is a little bit more complex, we are doing this
  // after creating the view models so that we can use the swimlane colors
  // to add the incoming/outgoing changes history items view models to the
  // correct swimlanes.
  addIncomingOutgoingChangesHistoryItems(
    viewModels,
    currentHistoryItemRef,
    currentHistoryItemRemoteRef,
    addIncomingChanges,
    addOutgoingChanges,
    mergeBase,
  );

  return viewModels;
}

function addIncomingOutgoingChangesHistoryItems(
  viewModels: ISCMHistoryItemViewModel[],
  currentHistoryItemRef?: ISCMHistoryItemRef,
  currentHistoryItemRemoteRef?: ISCMHistoryItemRef,
  addIncomingChanges?: boolean,
  addOutgoingChanges?: boolean,
  mergeBase?: string,
): void {
  if (currentHistoryItemRef?.revision !== currentHistoryItemRemoteRef?.revision && mergeBase) {
    // Incoming changes node
    if (addIncomingChanges && currentHistoryItemRemoteRef && currentHistoryItemRemoteRef.revision !== mergeBase) {
      // Find the before/after indices using the merge base (might not be present if the merge base history item is not loaded yet)
      const beforeHistoryItemIndex = viewModels.findLastIndex((vm) => vm.outputSwimlanes.some((node) => node.id === mergeBase));
      const afterHistoryItemIndex = viewModels.findIndex((vm) => vm.historyItem.id === mergeBase);
      const before = viewModels[beforeHistoryItemIndex];
      const after = viewModels[afterHistoryItemIndex];

      if (before !== undefined && after !== undefined) {
        // There is a known edge case in which the incoming changes have already
        // been merged. For this scenario, we will not be showing the incoming
        // changes history item. https://github.com/microsoft/vscode/issues/276064
        const incomingChangeMerged =
          before.historyItem.parentIds.length === 2 && before.historyItem.parentIds.includes(mergeBase);

        if (!incomingChangeMerged) {
          // Update the before node so that the incoming and outgoing swimlanes
          // point to the `incoming-changes` node instead of the merge base
          const toIncoming = (node: ISCMHistoryItemGraphNode): ISCMHistoryItemGraphNode =>
            node.id === mergeBase && node.color === historyItemRemoteRefColor ? { ...node, id: SCMIncomingHistoryItemId } : node;
          const updatedBefore = {
            ...before,
            inputSwimlanes: before.inputSwimlanes.map(toIncoming),
            outputSwimlanes: before.outputSwimlanes.map(toIncoming),
          };
          viewModels[beforeHistoryItemIndex] = updatedBefore;

          // Create incoming changes node
          const inputSwimlanes = updatedBefore.outputSwimlanes.map((i) => ({ ...i }));
          const outputSwimlanes = after.inputSwimlanes.map((i) => ({ ...i }));

          // Insert incoming changes node
          viewModels.splice(afterHistoryItemIndex, 0, {
            historyItem: { id: SCMIncomingHistoryItemId, parentIds: [mergeBase] },
            kind: 'incoming-changes',
            inputSwimlanes,
            outputSwimlanes,
          });
        }
      }
    }

    // Outgoing changes node
    const currentRevision = currentHistoryItemRef?.revision;
    if (addOutgoingChanges && currentRevision && currentRevision !== mergeBase) {
      // Find the index of the current history item view model (might not be present if the current history item is not loaded yet)
      const currentHistoryItemRefIndex = viewModels.findIndex((vm) => vm.kind === 'HEAD' && vm.historyItem.id === currentRevision);
      const current = viewModels[currentHistoryItemRefIndex];

      if (current !== undefined) {
        // Copy the input swimlanes from the current history item ref
        const inputSwimlanes = current.inputSwimlanes.slice(0);

        // Copy the input swimlanes and add the current history item ref
        const outputSwimlanes = inputSwimlanes.slice(0).concat({
          id: currentRevision,
          color: historyItemRefColor,
        });

        // Insert outgoing changes node
        viewModels.splice(currentHistoryItemRefIndex, 0, {
          historyItem: { id: SCMOutgoingHistoryItemId, parentIds: [currentRevision] },
          kind: 'outgoing-changes',
          inputSwimlanes,
          outputSwimlanes,
        });

        // Update the input swimlane for the current history item
        // ref so that it connects with the outgoing changes node
        current.inputSwimlanes.push({
          id: currentRevision,
          color: historyItemRefColor,
        });
      }
    }
  }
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
