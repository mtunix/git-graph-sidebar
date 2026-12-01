/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See ThirdPartyNotices.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Ported from microsoft/vscode 1.148.0, src/vs/workbench/contrib/scm/browser/scmHistory.ts
// (renderSCMHistoryItemGraph, renderSCMHistoryGraphPlaceholder). style.css carries the matching scm.css rules.

import type { JSX } from 'preact';
import { GraphColor, type GraphCurve, type RowGraph } from '../protocol';

/** Also the native tree's row height: the graph fills its row. */
export const SWIMLANE_HEIGHT = 22;
const SWIMLANE_WIDTH = 11;
const SWIMLANE_CURVE_RADIUS = 5;
const CIRCLE_RADIUS = 4;
const CIRCLE_STROKE_WIDTH = 2;

export const COLOR_VARIABLES: Record<GraphColor, string> = {
  [GraphColor.foreground1]: 'var(--vscode-scmGraph-foreground1)',
  [GraphColor.foreground2]: 'var(--vscode-scmGraph-foreground2)',
  [GraphColor.foreground3]: 'var(--vscode-scmGraph-foreground3)',
  [GraphColor.foreground4]: 'var(--vscode-scmGraph-foreground4)',
  [GraphColor.foreground5]: 'var(--vscode-scmGraph-foreground5)',
  [GraphColor.historyItemRef]: 'var(--vscode-scmGraph-historyItemRefColor)',
  [GraphColor.historyItemRemoteRef]: 'var(--vscode-scmGraph-historyItemRemoteRefColor)',
  [GraphColor.historyItemBaseRef]: 'var(--vscode-scmGraph-historyItemBaseRefColor)',
};

function laneX(lane: number): number {
  return SWIMLANE_WIDTH * (lane + 1);
}

function verticalLine(lane: number): string {
  return ['M', laneX(lane), 0, 'V', SWIMLANE_HEIGHT].join(' ');
}

function pathData(curve: GraphCurve, node: number): string {
  const W = SWIMLANE_WIDTH;
  const H = SWIMLANE_HEIGHT;
  const R = SWIMLANE_CURVE_RADIUS;
  switch (curve.kind) {
    case 'lane': {
      const { from, to } = curve;
      return from === to
        ? verticalLine(from)
        : ['M', laneX(from), 0, 'V', 6, 'A', R, R, 0, 0, 1, laneX(from) - R, H / 2, 'H', laneX(to) + R, 'A', R, R, 0, 0, 0, laneX(to), H / 2 + R, 'V', H].join(' ');
    }
    case 'merge':
      return ['M', laneX(curve.from), 0, 'A', W, W, 0, 0, 1, W * curve.from, W, 'H', laneX(node)].join(' ');
    case 'branch':
      return ['M', W * curve.to, H / 2, 'A', W, W, 0, 0, 1, laneX(curve.to), H, 'M', W * curve.to, H / 2, 'H', laneX(node)].join(' ');
    case 'intoNode':
      return ['M', laneX(node), 0, 'V', H / 2].join(' ');
    case 'outOfNode':
      return ['M', laneX(node), H / 2, 'V', H].join(' ');
  }
}

function Path({ d, color, strokeWidth = 1 }: { readonly d: string; readonly color: GraphColor; readonly strokeWidth?: number }): JSX.Element {
  return <path d={d} fill="none" stroke-width={`${String(strokeWidth)}px`} stroke-linecap="round" style={{ stroke: COLOR_VARIABLES[color] }} />;
}

function Circle({
  lane,
  radius,
  strokeWidth,
  fill,
  dashedStroke,
}: {
  readonly lane: number;
  readonly radius: number;
  readonly strokeWidth: number;
  readonly fill?: GraphColor;
  readonly dashedStroke?: GraphColor;
}): JSX.Element {
  return (
    <circle
      cx={laneX(lane)}
      cy={SWIMLANE_WIDTH}
      r={radius}
      stroke-width={`${String(strokeWidth)}px`}
      stroke-dasharray={dashedStroke === undefined ? undefined : '4,2'}
      style={{
        ...(fill === undefined ? {} : { fill: COLOR_VARIABLES[fill] }),
        ...(dashedStroke === undefined ? {} : { stroke: COLOR_VARIABLES[dashedStroke] }),
      }}
    />
  );
}

function Node({ graph }: { readonly graph: RowGraph }): JSX.Element {
  const { node, nodeColor } = graph;
  switch (graph.nodeKind) {
    case 'HEAD':
      return (
        <>
          <Circle lane={node} radius={CIRCLE_RADIUS + 3} strokeWidth={CIRCLE_STROKE_WIDTH} fill={nodeColor} />
          <Circle lane={node} radius={CIRCLE_STROKE_WIDTH} strokeWidth={CIRCLE_RADIUS} />
        </>
      );
    case 'incoming-changes':
    case 'outgoing-changes':
      return (
        <>
          <Circle lane={node} radius={CIRCLE_RADIUS + 3} strokeWidth={CIRCLE_STROKE_WIDTH} fill={nodeColor} />
          <Circle lane={node} radius={CIRCLE_RADIUS + 1} strokeWidth={CIRCLE_STROKE_WIDTH + 1} />
          <Circle lane={node} radius={CIRCLE_RADIUS + 1} strokeWidth={CIRCLE_STROKE_WIDTH - 1} dashedStroke={nodeColor} />
        </>
      );
    case 'merge':
      return (
        <>
          <Circle lane={node} radius={CIRCLE_RADIUS + 2} strokeWidth={CIRCLE_STROKE_WIDTH} fill={nodeColor} />
          <Circle lane={node} radius={CIRCLE_RADIUS - 1} strokeWidth={CIRCLE_STROKE_WIDTH} fill={nodeColor} />
        </>
      );
    case 'node':
      return <Circle lane={node} radius={CIRCLE_RADIUS + 1} strokeWidth={CIRCLE_STROKE_WIDTH} fill={nodeColor} />;
  }
}

/** A commit row's lanes, curves and node. */
export function Graph({ graph }: { readonly graph: RowGraph }): JSX.Element {
  const lanes = Math.max(graph.inputLanes.length, graph.outputLanes.length, 1);
  return (
    <svg class={`graph graph-${graph.nodeKind}`} width={SWIMLANE_WIDTH * (lanes + 1)} height={SWIMLANE_HEIGHT}>
      {graph.curves.map((curve, i) => (
        <Path key={i} d={pathData(curve, graph.node)} color={curve.color} />
      ))}
      <Node graph={graph} />
    </svg>
  );
}

/** Lanes continuing straight through a row that is not a commit, e.g. a file of the commit above; `highlight` is drawn thick. */
export function LanePlaceholder({ lanes, highlight }: { readonly lanes: readonly GraphColor[]; readonly highlight?: number }): JSX.Element {
  return (
    <svg class="graph" width={SWIMLANE_WIDTH * (lanes.length + 1)} height={SWIMLANE_HEIGHT}>
      {lanes.map((color, lane) => (
        <Path key={lane} d={verticalLine(lane)} color={color} strokeWidth={lane === highlight ? 3 : 1} />
      ))}
    </svg>
  );
}
