/** The selection events our cursor moves still owe, oldest first; they arrive late, possibly after the next command ran. */
export class CursorEchoes {
  private pending: { readonly uri: string; readonly line: number }[] = [];

  /** A move of ours set the cursor of the document `uri` (`Uri.toString()`) to `line`. */
  expect(uri: string, line: number): void {
    this.pending.push({ uri, line });
  }

  /** Whether the document's selection event is one of our moves'; the document's moves up to that one are then paid. */
  owes(uri: string, line: number): boolean {
    const mine = this.pending.filter((echo) => echo.uri === uri);
    const paid = mine.findIndex((echo) => echo.line === line);
    // Another move pays all of the document's older moves; a move of the user's, all of them.
    const settled = new Set(paid === -1 ? mine : mine.slice(0, paid + 1));
    this.pending = this.pending.filter((echo) => !settled.has(echo));
    return paid !== -1;
  }
}
