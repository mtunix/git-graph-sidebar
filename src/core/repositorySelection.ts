/** Which open repository the graph shows: the picked one, else the one last followed, else the first opened. */
export class RepositorySelection {
  private readonly open: string[] = [];
  private followed: string | undefined;
  private chosen: string | undefined;

  get current(): string | undefined {
    return this.chosen ?? this.followed ?? this.open[0];
  }

  /** The picker's choice; undefined for Auto. */
  get picked(): string | undefined {
    return this.chosen;
  }

  /** In opening order. */
  get roots(): readonly string[] {
    return this.open;
  }

  opened(root: string): void {
    if (!this.open.includes(root)) {
      this.open.push(root);
    }
  }

  closed(root: string): void {
    const index = this.open.indexOf(root);
    if (index !== -1) {
      this.open.splice(index, 1);
    }
    if (this.followed === root) {
      this.followed = undefined;
    }
    if (this.chosen === root) {
      this.chosen = undefined;
    }
  }

  /** Selected in Source Control, or holding the active editor's file. */
  follow(root: string): void {
    if (this.open.includes(root)) {
      this.followed = root;
    }
  }

  /** A command's target: replaces the pick, else is followed, so Auto stays Auto. */
  switchTo(root: string): void {
    if (this.chosen === undefined) {
      this.follow(root);
    } else {
      this.pick(root);
    }
  }

  /** Undefined: Auto, which shows the followed repository. */
  pick(root: string | undefined): void {
    if (root === undefined || this.open.includes(root)) {
      this.chosen = root;
    }
  }
}
