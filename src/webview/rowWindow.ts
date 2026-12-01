export interface RowWindow {
  /** First row to render. */
  readonly start: number;
  /** One past the last row to render. */
  readonly end: number;
  /** Loaded rows below the viewport. */
  readonly rowsBelow: number;
}

/** The rows a fixed-height list renders for a scroll position: the visible ones plus `overscan` on each side. */
export function rowWindow(scrollTop: number, viewportHeight: number, rowHeight: number, rowCount: number, overscan: number): RowWindow {
  const firstVisible = Math.floor(scrollTop / rowHeight);
  const pastLastVisible = Math.min(rowCount, Math.ceil((scrollTop + viewportHeight) / rowHeight));
  return {
    start: Math.max(0, Math.min(firstVisible, rowCount) - overscan),
    end: Math.min(rowCount, pastLastVisible + overscan),
    rowsBelow: rowCount - pastLastVisible,
  };
}
