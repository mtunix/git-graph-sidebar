/** A command's action on a view's page, held until the page is ready for it; the latest command's replaces it. */
export class PendingAction<T> {
  private held: { readonly viewId: string; readonly action: T } | undefined;

  /** The returned function drops this action, unless it was taken or replaced since. */
  hold(viewId: string, action: T): () => void {
    const held = { viewId, action };
    this.held = held;
    return () => {
      if (this.held === held) {
        this.held = undefined;
      }
    };
  }

  /** Hands out the action held for `viewId`, once. */
  take(viewId: string): T | undefined {
    const held = this.held;
    if (held?.viewId !== viewId) {
      return undefined;
    }
    this.held = undefined;
    return held.action;
  }

  /** The view's page went away before it was ready. */
  drop(viewId: string): void {
    this.take(viewId);
  }
}
