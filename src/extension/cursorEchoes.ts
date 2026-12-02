/** The selection events our cursor moves still owe, oldest first; they arrive late, possibly after the next command ran. */
export class CursorEchoes {
  private pending: { readonly uri: string; readonly line: number }[] = [];

  /** A move of ours set the cursor of the document `uri` (`Uri.toString()`) to `line`. */
  expect(uri: string, line: number): void {
    this.pending.push({ uri, line });
  }

  /** Whether the document's selection event is one of our moves', which pays the moves up to it, or older than a move
   * still owed: the editor reports moves in the order it makes them. */
  isEchoOrOlder(uri: string, line: number): boolean {
    const mine = this.pending.filter((echo) => echo.uri === uri);
    const paid = new Set(mine.slice(0, mine.findIndex((echo) => echo.line === line) + 1));
    this.pending = this.pending.filter((echo) => !paid.has(echo));
    return mine.length > 0;
  }
}
