/** ↑/↓ through the search history, over the history as it was at the first ↑: each recalled query runs and moves first. */
export interface Recall {
  /** Newest first. */
  readonly entries: readonly string[];
  /** -1: the draft. */
  readonly index: number;
  /** The text before the first ↑. */
  readonly draft: string;
}

/** The query ↑ (`older`) or ↓ (`newer`) shows in a search box showing `text`; undefined when the text stays. A text the
 * recall did not put there starts a new recall. */
export function recallSearch(
  recall: Recall | undefined,
  history: readonly string[],
  text: string,
  direction: 'older' | 'newer',
): { readonly recall: Recall; readonly text: string } | undefined {
  const from = recall !== undefined && shownBy(recall, recall.index) === text ? recall : { entries: history, index: -1, draft: text };
  const step = direction === 'older' ? 1 : -1;
  let index = from.index + step;
  while (index >= -1 && index < from.entries.length && shownBy(from, index) === text) {
    index += step;
  }
  if (index < -1 || index >= from.entries.length) {
    return undefined;
  }
  return { recall: { ...from, index }, text: shownBy(from, index) };
}

function shownBy({ entries, draft }: Recall, index: number): string {
  return entries[index] ?? draft;
}
