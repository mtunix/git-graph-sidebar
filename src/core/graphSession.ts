import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  GraphColor,
  parseWebviewMessage,
  type ChangesDirection,
  type CommitDetails,
  type CommitRef,
  type CommitRow,
  type ComparisonRow,
  type FileChange,
  type FilesOwner,
  type HistoryRow,
  type HostMessage,
  type JumpToMatchMessage,
  type RefFilter,
  type RevealCommitMessage,
  type ReviewFileMessage,
  type SearchError,
  type SearchInput,
  type SearchMessage,
  type SearchResultRow,
  type WebviewMessage,
} from '../protocol';
import { readCommitDetails } from './commitDetails';
import { readCommitFiles, readComparedFiles, type ComparedFiles } from './commitFiles';
import { parseDecorations } from './decorations';
import { errorMessage } from './errorMessage';
import { epochMilliseconds, GitFieldStream, parseParentIds, runGit } from './git';
import { compareHistoryItemRefs, LaneLayout, toRowGraph, type ISCMHistoryItem, type LaneLayoutOptions, type LaneLayoutViewModel } from './laneLayout';
import { isAncestor, linkedRemote, reachesBeyond, readMergeBase, readRefs, revisionsOf, selectRefs, type HistoryRef, type RepositoryRefs } from './refs';
import { RegexTimeoutError } from './regexMatcher';
import { commitUrlFor, type CommitUrl } from './remoteUrl';
import { toDiffRequest, type Comparison, type DiffRequest, type RangeComparison, type RevisionFile } from './revision';
import { start, type ReviewPosition, type ReviewStart } from './reviewNavigator';
import { readMatchGraph, searchHistory, type HistoryWalk } from './search';
import { compileSearchQuery, InvalidRegexError, parseSearchQuery, RepeatedPrefixError, type CompiledSearch } from './searchQuery';

export const DEFAULT_PAGE_SIZE = 200;
/** Where doubling batches stop growing: each batch is one `appendRows`, which the view lays out at once. */
const MAX_BATCH_COMMITS = 12_800;

export interface GraphSessionOptions {
  readonly repositoryRoot: string;
  readonly gitPath: string;
  readonly pageSize: number;
  /** `MAX_BATCH_COMMITS` when absent. */
  readonly maxBatchCommits?: number | undefined;
  /** Auto when absent. */
  readonly refFilter?: RefFilter | undefined;
  /** Both when absent. */
  readonly shownChanges?: ShownChanges | undefined;
}

/** Which changes rows the graph adds: `scm.graph.showIncomingChanges`, `scm.graph.showOutgoingChanges`. */
export interface ShownChanges {
  readonly incoming: boolean;
  readonly outgoing: boolean;
}

/** A file for the host to show; `missing`: a repository-relative path that is no longer a file in the working tree. */
export type FileView =
  | { readonly kind: 'revision'; readonly file: RevisionFile }
  | { readonly kind: 'workingTree'; readonly path: string; readonly reveal: boolean }
  | { readonly kind: 'missing'; readonly path: string };

/** One pass over the history, page by page; the layout continues across pages. */
interface History {
  readonly abort: AbortController;
  /** Aborted by a reset or by dispose. */
  readonly signal: AbortSignal;
  readonly graph: Promise<HistoryGraph>;
  /** Commits in the first page; later pages hold the page size. */
  readonly firstPage: number;
  posted: boolean;
  /** Posted commits' places in graph order. */
  readonly positions: Map<string, number>;
  /** No page follows: one came back without commits, or git failed. */
  ended: boolean;
  loading: Promise<void> | undefined;
}

/** The search Highlight mode jumps between the matches of. */
interface SearchRun {
  readonly id: number;
  /** Grows as matches stream in. */
  readonly matches: Set<string>;
  /** Settles when the search ends, however it ends; absent once it has. */
  running: Promise<unknown> | undefined;
}

/** A history pass's refs, read when it starts; features scoped to the graph's refs read them here. */
interface HistoryGraph {
  readonly refs: RepositoryRefs;
  /** The refs the ref filter draws. */
  readonly drawn: readonly HistoryRef[];
  /** Absent when no ref is drawn. */
  log: GitFieldStream | undefined;
  readonly layout: LaneLayout;
  /** Of the current branch and its upstream; read only when the graph draws either. */
  readonly mergeBase: string | undefined;
  /** Absent when the linked remote's host is unknown. */
  readonly commitUrl: CommitUrl | undefined;
}

/** The Comparison row; once the view listed a working-tree Comparison's files, `listed` holds the files last posted. */
interface PinnedComparison {
  readonly row: ComparisonRow;
  listed: readonly FileChange[] | undefined;
}

/** `refCheck`: on a repository change; `reload`: a new history's first page while the previous one's rows are shown. */
type FailedRead = 'refCheck' | 'reload' | 'nextPage';

/** Hash, parents, subject, refs, author name, author date; `parseCommits` reads them by position. */
const LOG_FIELDS = ['%H', '%P', '%s', '%D', '%an', '%at'];

/** What a session asks of the editor hosting its view. */
export interface SessionHost {
  /** To the view. */
  post(message: HostMessage): void;
  openDiff(diff: DiffRequest): Promise<void>;
  /** Writes the clipboard. */
  copy(text: string): Promise<void>;
  startReview(review: ReviewStart): Promise<void>;
  showFile(file: FileView): Promise<void>;
  /** Opens a web page. */
  openExternal(url: string): Promise<void>;
}

/** Git state of one repository, driven by webview messages. */
export class GraphSession {
  private readonly lifetime = new AbortController();
  private history: History | undefined;
  private filter: RefFilter;
  private shownChanges: ShownChanges;
  private searchAbort = new AbortController();
  private searchRun: SearchRun | undefined;
  /** Numbers reveals; only the latest one reveals, unless a search came after it. */
  private latestReveal = 0;
  /** The view sends a search again for each new history; only a changed one is a new search. */
  private lastSearch: SearchInput | undefined;
  // By hash and chosen parent, by a changes row's direction and ends, or by a Comparison's `left..right`: commits are
  // immutable, so a file list never goes stale.
  private readonly fileLists = new Map<string, Promise<ComparedFiles>>();
  /** By left commit, until `forgetWorkingTree`. */
  private readonly workingTreeLists = new Map<string, Promise<ComparedFiles>>();
  /** Counts `forgetWorkingTree` calls: a working-tree list read before the latest one is stale. */
  private workingTreeVersion = 0;
  private comparison: PinnedComparison | undefined;
  private selectedForCompare: string | undefined;
  private reviewFile: ReviewFileMessage = { type: 'reviewFile' };
  /** As last posted since the view's `ready`. */
  private commitLinks = false;
  /** The view shows rows, not an empty state; a git failure then keeps them. */
  private rowsShown = false;
  /** What Retry runs: the read whose failure the view shows over its rows. */
  private failedRead: { readonly read: FailedRead; readonly retry: () => Promise<void> } | undefined;

  constructor(
    private readonly options: GraphSessionOptions,
    private readonly host: SessionHost,
  ) {
    this.filter = options.refFilter ?? 'auto';
    this.shownChanges = options.shownChanges ?? { incoming: true, outgoing: true };
  }

  get refFilter(): RefFilter {
    return this.filter;
  }

  get repositoryRoot(): string {
    return this.options.repositoryRoot;
  }

  /** Reads the repository's refs fresh, for the ref filter picker. */
  readRefs(): Promise<RepositoryRefs> {
    return readRefs(this.options.gitPath, this.options.repositoryRoot, this.lifetime.signal);
  }

  /** Rejects on a malformed message or a git failure; resolves silently once disposed. */
  async handle(message: unknown): Promise<void> {
    const request = parseWebviewMessage(message);
    await this.untilDisposed(this.dispatch(request));
  }

  /** The Refresh button: reloads the history, lists a working-tree Comparison anew. */
  refresh(): Promise<void> {
    this.forgetWorkingTree();
    return this.untilDisposed(Promise.all([this.reload(), this.relistComparison()]).then(() => undefined));
  }

  /** Reloads the history as deep as loaded, with these changes rows. */
  showChanges(shown: ShownChanges): Promise<void> {
    this.shownChanges = shown;
    return this.history === undefined ? Promise.resolve() : this.refresh();
  }

  /** Built-in Git saw the repository change; reloads the history when a ref moved, lists a working-tree Comparison anew. */
  repositoryChanged(): Promise<void> {
    this.forgetWorkingTree();
    return this.untilDisposed(Promise.all([this.reloadIfRefsMoved(), this.relistComparison()]).then(() => undefined));
  }

  /** Where the review is, in whichever repository; the view marks the file when the review is in this one. */
  showReviewPosition(position: ReviewPosition | undefined): void {
    if (position?.repositoryRoot !== this.options.repositoryRoot) {
      this.reviewFile = { type: 'reviewFile' };
    } else {
      const owner = reviewedOwner(position);
      this.reviewFile = owner === undefined ? { type: 'reviewFile' } : { type: 'reviewFile', file: { ...owner, path: position.path } };
    }
    this.host.post(this.reviewFile);
  }

  /** Reveals the commit with its file `path` marked; a commit the ref filter does not draw shows as a hash search of all
   * branches. */
  revealCommit(hash: string, path: string): Promise<void> {
    return this.untilDisposed(
      this.showInGraph({ type: 'revealCommit', hash, path }, () => {
        this.host.post({ type: 'showSearch', text: `hash:${hash}`, allBranches: true });
      }),
    );
  }

  /** Kills running git processes; later results are dropped. */
  dispose(): void {
    this.lifetime.abort();
  }

  /** Resolves silently once disposed: git killed by `dispose` rejects. */
  private async untilDisposed(task: Promise<void>): Promise<void> {
    try {
      await task;
    } catch (error) {
      if (this.lifetime.signal.aborted) {
        return;
      }
      throw error;
    }
  }

  private async dispatch(request: WebviewMessage): Promise<void> {
    switch (request.type) {
      case 'ready':
        if (this.reviewFile.file !== undefined) {
          this.host.post(this.reviewFile);
        }
        if (this.comparison !== undefined) {
          this.comparison.listed = undefined;
          this.host.post({ type: 'comparison', row: this.comparison.row });
        }
        if (this.selectedForCompare !== undefined) {
          this.host.post({ type: 'compareSelection', hash: this.selectedForCompare });
        }
        this.commitLinks = false;
        this.rowsShown = false;
        this.failedRead = undefined;
        this.resetHistory();
        await this.loadNextPage();
        return;
      case 'loadNextPage':
        await this.loadNextPage();
        return;
      case 'retry':
        await this.failedRead?.retry();
        return;
      case 'setRefFilter':
        this.filter = request.filter;
        this.resetHistory();
        await this.loadNextPage();
        return;
      case 'expandCommit': {
        if ('left' in request && request.right === undefined) {
          await this.listWorkingTree(request.left);
          return;
        }
        const history = this.history;
        // The view asks again for a range once the new history's rows arrive; `readPage` posts a failed history.
        const dropped = async (): Promise<boolean> =>
          'direction' in request && (history !== this.history || rangeIn(await history?.graph.catch(() => undefined), request.direction) === undefined);
        let compared: ComparedFiles;
        try {
          compared = await this.filesOf(request);
        } catch (error) {
          if (await dropped()) {
            return;
          }
          throw error;
        }
        if (await dropped()) {
          return;
        }
        const { files, parents = [] } = compared;
        this.host.post({ ...request, type: 'commitFiles', files, ...(parents.length > 1 ? { parents } : {}) });
        return;
      }
      case 'loadCommitDetails':
        this.host.post({ type: 'commitDetails', hash: request.hash, details: await this.detailsOf(request.hash) });
        return;
      case 'copyHash':
        await this.host.copy(request.hash);
        return;
      case 'copyMessage':
        await this.host.copy((await this.detailsOf(request.hash)).message);
        return;
      case 'openDiff':
        await this.host.openDiff(toDiffRequest(this.options.repositoryRoot, ...(await this.changeOf(request, request.path)), request.preview));
        return;
      case 'openFile': {
        if (request.at === 'workingTree') {
          await this.showWorkingTreeFile(request, request.path, false);
          return;
        }
        const { left, right } = toDiffRequest(this.options.repositoryRoot, ...(await this.changeOf(request, request.path)), true);
        if ('absolutePath' in right) {
          await this.host.showFile({ kind: 'workingTree', path: right.absolutePath, reveal: false });
          return;
        }
        // A deleted file's commit side is empty; its base side is the last version.
        await this.host.showFile({ kind: 'revision', file: right.revision === undefined ? left : right });
        return;
      }
      case 'revealFile':
        await this.showWorkingTreeFile(request, request.path, true);
        return;
      case 'copyPath':
        await this.changeOf(request, request.path);
        await this.host.copy(request.path);
        return;
      case 'openCommitOnRemote': {
        const url = (await this.history?.graph)?.commitUrl?.(request.hash);
        if (url === undefined) {
          throw new Error(`No web page for ${request.hash} on the linked remote`);
        }
        await this.host.openExternal(url);
        return;
      }
      case 'startReview': {
        const comparison = await this.filesOf(request);
        const effect = start(comparison.files.map((f) => f.path), request.path);
        if (effect.type === 'openFile') {
          await this.host.startReview({ repositoryRoot: this.options.repositoryRoot, ...comparison, index: effect.index });
        }
        return;
      }
      case 'search': {
        const { text, matchCase, regex, allBranches } = request;
        const input = { text, matchCase, regex, allBranches };
        if (text.trim() !== '' && !isDeepStrictEqual(input, this.lastSearch)) {
          this.latestReveal++;
        }
        this.lastSearch = input;
        const run: SearchRun = { id: request.id, matches: new Set(), running: undefined };
        // The graph never loads the matches beyond its refs.
        this.searchRun = request.allBranches ? undefined : run;
        const searching = this.search(request, run.matches);
        const settle = (): void => {
          run.running = undefined;
        };
        run.running = searching.then(settle, settle);
        await searching;
        return;
      }
      case 'jumpToMatch':
        await this.jumpToMatch(request);
        return;
      case 'showInGraph':
        await this.showInGraph({ type: 'revealCommit', hash: request.hash });
        return;
      case 'selectForCompare':
        this.selectForCompare(request.hash);
        return;
      case 'compareWithSelected': {
        const selected = this.selectedForCompare;
        if (selected === undefined) {
          throw new Error('No commit is selected for compare');
        }
        if (request.hash === selected) {
          return;
        }
        // The ancestor is left; of unrelated commits, the one picked first.
        const left = (await isAncestor(this.options.gitPath, this.options.repositoryRoot, request.hash, selected, this.lifetime.signal)) ? request.hash : selected;
        await this.compare(left, left === selected ? request.hash : selected);
        this.selectForCompare(undefined);
        return;
      }
      case 'compareWithWorkingTree':
        await this.compare(request.hash, undefined);
        return;
      case 'closeComparison':
        this.comparison = undefined;
        this.host.post({ type: 'comparison' });
        return;
    }
  }

  private selectForCompare(hash: string | undefined): void {
    this.selectedForCompare = hash;
    this.host.post(hash === undefined ? { type: 'compareSelection' } : { type: 'compareSelection', hash });
  }

  /** Replaces the Comparison row; `right` absent: the working tree. */
  private async compare(left: string, right: string | undefined): Promise<void> {
    const { gitPath, repositoryRoot } = this.options;
    const [leftSubject = '', rightSubject = ''] = await readSubjects(gitPath, repositoryRoot, right === undefined ? [left] : [left, right], this.lifetime.signal);
    const row: ComparisonRow = right === undefined ? { left, leftSubject } : { left, right, leftSubject, rightSubject };
    this.forgetWorkingTree();
    this.comparison = { row, listed: undefined };
    this.host.post({ type: 'comparison', row });
  }

  /** Posts the files of `left` against the working tree; for the Comparison row, again on each repository change that
   * changes them. */
  private async listWorkingTree(left: string): Promise<void> {
    const comparison = this.comparison;
    const watched = comparison?.row.left === left && comparison.row.right === undefined ? comparison : undefined;
    let version: number;
    let files: readonly FileChange[];
    do {
      version = this.workingTreeVersion;
      ({ files } = await this.filesOf({ left }));
    } while (watched !== undefined && version !== this.workingTreeVersion);
    if (watched !== undefined) {
      watched.listed = files;
    }
    this.host.post({ type: 'commitFiles', left, files });
  }

  /** A working-tree list read before now is stale. */
  private forgetWorkingTree(): void {
    this.workingTreeVersion++;
    this.workingTreeLists.clear();
  }

  private async relistComparison(): Promise<void> {
    const comparison = this.comparison;
    if (comparison?.listed === undefined || comparison.row.right !== undefined) {
      return;
    }
    const { left } = comparison.row;
    const version = this.workingTreeVersion;
    const { files } = await this.filesOf({ left });
    if (comparison !== this.comparison || version !== this.workingTreeVersion || isDeepStrictEqual(files, comparison.listed)) {
      return;
    }
    comparison.listed = files;
    this.host.post({ type: 'commitFiles', left, files });
  }

  /** The comparison and its change of `path`; rejects a path it does not change, so no other file is reached. */
  private async changeOf(owner: FilesOwner, path: string): Promise<[comparison: Comparison, file: FileChange]> {
    const { files, ...comparison } = await this.filesOf(owner);
    const file = files.find((f) => f.path === path);
    if (file === undefined) {
      throw new Error(`${path} is not changed by ${'hash' in owner ? owner.hash : 'direction' in owner ? `the ${owner.direction} changes` : 'the comparison'}`);
    }
    return [comparison, file];
  }

  private async showWorkingTreeFile(owner: FilesOwner, path: string, reveal: boolean): Promise<void> {
    await this.changeOf(owner, path);
    const absolute = join(this.options.repositoryRoot, path);
    await this.host.showFile((await isFile(absolute)) ? { kind: 'workingTree', path: absolute, reveal } : { kind: 'missing', path });
  }

  private async detailsOf(hash: string): Promise<CommitDetails> {
    const { gitPath, repositoryRoot } = this.options;
    const { files } = await this.filesOf({ hash });
    return readCommitDetails(gitPath, repositoryRoot, hash, files, this.lifetime.signal);
  }

  private async filesOf(owner: FilesOwner): Promise<ComparedFiles> {
    const { gitPath, repositoryRoot } = this.options;
    if ('hash' in owner) {
      const { hash, parent } = owner;
      return cached(this.fileLists, parent === undefined ? hash : `${hash}:${parent}`, () => readCommitFiles(gitPath, repositoryRoot, hash, parent, this.lifetime.signal));
    }
    if ('left' in owner) {
      const { left, right } = owner;
      if (right === undefined) {
        return cached(this.workingTreeLists, left, () => readComparedFiles(gitPath, repositoryRoot, { base: left, range: 'comparison' }, this.lifetime.signal));
      }
      return cached(this.fileLists, `${left}..${right}`, () => readComparedFiles(gitPath, repositoryRoot, { commit: right, base: left, range: 'comparison' }, this.lifetime.signal));
    }
    const range = await this.rangeOf(owner.direction);
    return cached(this.fileLists, `${owner.direction}:${range.base}..${range.commit}`, () =>
      readComparedFiles(gitPath, repositoryRoot, range, this.lifetime.signal),
    );
  }

  private async rangeOf(direction: ChangesDirection): Promise<RangeComparison> {
    const range = rangeIn(await this.history?.graph, direction);
    if (range === undefined) {
      throw new Error(`No ${direction} changes`);
    }
    return range;
  }

  /** Commit, checkout, fetch, pull and rebase all move a ref; built-in Git also reports changes that move none. */
  private async reloadIfRefsMoved(): Promise<void> {
    const history = this.history;
    if (history === undefined) {
      return;
    }
    let shown: RepositoryRefs | undefined;
    let current: RepositoryRefs;
    try {
      [shown, current] = await Promise.all([
        history.graph.then(
          (graph) => graph.refs,
          () => undefined,
        ),
        readRefs(this.options.gitPath, this.options.repositoryRoot, history.signal),
      ]);
    } catch (error) {
      if (!history.signal.aborted && this.refCheckOwnsFailure) {
        this.postGitFailure(error, 'refCheck', () => this.reloadIfRefsMoved());
      }
      return;
    }
    if (isDeepStrictEqual(shown, current)) {
      if (this.refCheckOwnsFailure) {
        this.clearGitFailure();
      }
      return;
    }
    if (this.selectedForCompare !== undefined) {
      this.selectForCompare(undefined);
    }
    await this.reload();
  }

  /** Starts over with as many commits as were loaded, so the view keeps its scroll position. */
  private async reload(): Promise<void> {
    // A history that has not posted yet is itself a reload of `firstPage` commits.
    const depth = this.history === undefined ? 0 : Math.max(this.history.positions.size, this.history.firstPage);
    this.resetHistory();
    this.history = this.openHistory(Math.max(depth, this.options.pageSize));
    await this.loadNextPage();
  }

  /** A failed reload or page keeps its error and Retry through ref checks: the refs alone don't fix them. */
  private get refCheckOwnsFailure(): boolean {
    return this.failedRead === undefined || this.failedRead.read === 'refCheck';
  }

  /** Rows shown stay, with the failure over them; otherwise the failure replaces the view. */
  private postGitFailure(error: unknown, read: FailedRead, retry: () => Promise<void>): void {
    const message = errorMessage(error);
    if (!this.rowsShown) {
      this.host.post({ type: 'emptyState', reason: 'gitFailed', message });
      return;
    }
    this.failedRead = { read, retry };
    this.host.post({ type: 'gitError', error: { message, nextPage: read === 'nextPage' } });
  }

  private clearGitFailure(): void {
    if (this.failedRead !== undefined) {
      this.failedRead = undefined;
      this.host.post({ type: 'gitError' });
    }
  }

  /** Cancels loading; the next page starts over from the newest commit. */
  private resetHistory(): void {
    this.history?.abort.abort();
    this.history = undefined;
  }

  /** Concurrent requests share the pages being loaded. The view lays out all its rows per `appendRows`: a reveal far down
   * doubles `pages` per call up to `maxBatchCommits`, so it lays out a few times, not once a page. */
  private loadNextPage(pages = 1): Promise<void> {
    const history = (this.history ??= this.openHistory());
    history.loading ??= this.readPage(history, pages).finally(() => {
      history.loading = undefined;
    });
    return history.loading;
  }

  private openHistory(firstPage = this.options.pageSize): History {
    const abort = new AbortController();
    const signal = AbortSignal.any([this.lifetime.signal, abort.signal]);
    return { abort, signal, graph: this.openGraph(this.filter, this.shownChanges, signal), firstPage, posted: false, positions: new Map(), ended: false, loading: undefined };
  }

  private async openGraph(filter: RefFilter, shownChanges: ShownChanges, signal: AbortSignal): Promise<HistoryGraph> {
    const { gitPath, repositoryRoot } = this.options;
    const refs = await readRefs(gitPath, repositoryRoot, signal);
    const drawn = selectRefs(refs, filter);
    const revisions = revisionsOf(drawn);
    const log = revisions.length === 0 ? undefined : this.openLog(revisions, signal, 0);
    const addIncomingChanges = shownChanges.incoming && draws(drawn, refs.upstream);
    const addOutgoingChanges = shownChanges.outgoing && draws(drawn, refs.current);
    const mergeBase = addIncomingChanges || addOutgoingChanges ? await readMergeBase(gitPath, repositoryRoot, refs, signal) : undefined;
    const layout = new LaneLayout({ ...layoutOptions(refs, drawn), addIncomingChanges, addOutgoingChanges, mergeBase });
    const remote = linkedRemote(refs);
    return { refs, drawn, log, layout, mergeBase, commitUrl: remote === undefined ? undefined : commitUrlFor(remote.fetchUrl) };
  }

  /** The history of `revisions` from its `skip`th commit. */
  private openLog(revisions: readonly string[], signal: AbortSignal, skip: number): GitFieldStream {
    const { gitPath, repositoryRoot } = this.options;
    return new GitFieldStream(
      gitPath,
      repositoryRoot,
      'log',
      ['-z', '--topo-order', '--decorate=full', `--format=${LOG_FIELDS.join('%x00')}`, `--skip=${String(skip)}`, '--stdin', '--'],
      signal,
      revisions.join('\n'),
    );
  }

  /** Reads the failed page again from a new log past the loaded commits: a failed log stays failed. */
  private async retryPage(history: History): Promise<void> {
    const graph = await history.graph;
    if (history !== this.history || graph.log === undefined) {
      return;
    }
    // A log reopened under a page being read would start behind that page.
    if (history.loading !== undefined) {
      await history.loading;
      return;
    }
    graph.log = this.openLog(revisionsOf(graph.drawn), history.signal, history.positions.size);
    await this.loadNextPage();
  }

  /** Posts the first page as `rows`, later `pages` pages as one `appendRows`; an empty first page as `emptyState`. */
  private async readPage(history: History, pages: number): Promise<void> {
    const { signal } = history;
    let graph: HistoryGraph;
    let fields: string[];
    try {
      graph = await history.graph;
      const commits = history.posted ? this.options.pageSize * pages : history.firstPage;
      fields = (await graph.log?.read(LOG_FIELDS.length * commits)) ?? [];
    } catch (error) {
      if (!signal.aborted) {
        history.ended = true;
        if (history.posted) {
          this.postGitFailure(error, 'nextPage', () => this.retryPage(history));
        } else {
          this.postGitFailure(error, 'reload', () => this.reload());
        }
      }
      return;
    }
    if (signal.aborted) {
      return;
    }
    const commits = parseCommits(fields);
    const rows = graph.layout.append(commits).map((viewModel): HistoryRow => {
      switch (viewModel.kind) {
        case 'incoming-changes':
          return { direction: 'incoming', ref: viewModel.historyItem.author, graph: toRowGraph(viewModel) };
        case 'outgoing-changes':
          return { direction: 'outgoing', ref: viewModel.historyItem.author, graph: toRowGraph(viewModel) };
        case 'HEAD':
        case 'node':
          return commitRow(viewModel);
      }
    });
    const commitLinks = graph.commitUrl !== undefined;
    if (commitLinks !== this.commitLinks) {
      this.commitLinks = commitLinks;
      this.host.post({ type: 'commitLinks', available: commitLinks });
    }
    if (history.posted) {
      this.host.post({ type: 'appendRows', rows });
    } else {
      this.rowsShown = rows.length > 0;
      this.host.post(this.rowsShown ? { type: 'rows', rows } : { type: 'emptyState', reason: 'noCommits' });
      history.posted = true;
    }
    this.clearGitFailure();
    history.ended = commits.length === 0;
    for (const { id } of commits) {
      history.positions.set(id, history.positions.size);
    }
  }

  /** Loads pages until the commit is loaded, then posts `reveal`; `notDrawn` runs when the graph does not draw it. A
   * reload's history takes the reveal over; resolves silently once a newer reveal or a search replaces it. */
  private async showInGraph(reveal: RevealCommitMessage, notDrawn?: () => void): Promise<void> {
    const id = ++this.latestReveal;
    let history = this.history;
    while (history !== undefined && id === this.latestReveal) {
      await this.revealIn(history, id, reveal, notDrawn);
      if (!history.signal.aborted || this.history === history) {
        return;
      }
      history = this.history;
    }
  }

  private async revealIn(history: History, id: number, reveal: RevealCommitMessage, notDrawn: (() => void) | undefined): Promise<void> {
    const { hash } = reveal;
    // `readPage` posts a failed graph.
    const graph = await history.graph.catch(() => undefined);
    if (graph === undefined) {
      return;
    }
    const { gitPath, repositoryRoot } = this.options;
    let undrawn: boolean;
    try {
      undrawn = await reachesBeyond(gitPath, repositoryRoot, [hash], revisionsOf(graph.drawn), history.signal);
    } catch (error) {
      if (history.signal.aborted) {
        return;
      }
      throw error;
    }
    if (undrawn) {
      if (id === this.latestReveal) {
        notDrawn?.();
      }
      return;
    }
    let pages = 1;
    while (!history.signal.aborted && id === this.latestReveal) {
      if (history.positions.has(hash)) {
        this.host.post(reveal);
        return;
      }
      if (history.ended) {
        return;
      }
      await this.loadNextPage(pages);
      pages = this.nextBatch(pages);
    }
  }

  /** Twice `pages`, up to the pages of `maxBatchCommits`. */
  private nextBatch(pages: number): number {
    const { pageSize, maxBatchCommits = MAX_BATCH_COMMITS } = this.options;
    return Math.max(1, Math.min(pages * 2, Math.floor(maxBatchCommits / pageSize)));
  }

  /** Loads pages until the match is loaded, waiting for the search before wrapping around; resolves silently once the
   * search or the history is replaced. */
  private async jumpToMatch({ id, direction, from }: JumpToMatchMessage): Promise<void> {
    const history = this.history;
    let pages = 1;
    for (;;) {
      const run = this.searchRun;
      if (history === undefined || history.signal.aborted || run?.id !== id) {
        return;
      }
      const { positions } = history;
      const hit = nearestMatch(positions, run.matches, (from === undefined ? undefined : positions.get(from)) ?? -1, direction);
      if (hit !== undefined) {
        this.host.post({ type: 'revealCommit', hash: hit });
        return;
      }
      if (history.ended || [...run.matches].every((hash) => positions.has(hash))) {
        // A match the search finds later may lie before the wrap.
        if (run.running !== undefined) {
          await run.running;
          continue;
        }
        const wrapped = nearestMatch(positions, run.matches, direction === 'next' ? -1 : Infinity, direction);
        if (wrapped !== undefined) {
          this.host.post({ type: 'revealCommit', hash: wrapped });
        }
        return;
      }
      await this.loadNextPage(pages);
      pages = this.nextBatch(pages);
    }
  }

  /** Streams matches over the drawn refs' full history, or every ref's; resolves silently once superseded. */
  private async search({ id, text, matchCase, regex, allBranches, graph }: SearchMessage, matches: Set<string>): Promise<void> {
    this.searchAbort.abort();
    this.searchAbort = new AbortController();
    const signal = AbortSignal.any([this.lifetime.signal, this.searchAbort.signal]);
    const query = parseSearchQuery(text, { matchCase, regex });
    if (query.terms.length === 0) {
      this.host.post({ type: 'searchResults', id, rows: [], done: true, canSearchAllBranches: false });
      return;
    }
    let compiled: CompiledSearch;
    try {
      compiled = compileSearchQuery(query);
    } catch (error) {
      if (error instanceof RepeatedPrefixError) {
        this.postSearchError(id, { repeatedPrefix: error.prefix });
        return;
      }
      if (!(error instanceof InvalidRegexError)) {
        throw error;
      }
      this.postSearchError(id, { invalidRegex: error.reason });
      return;
    }
    const { gitPath, repositoryRoot, pageSize } = this.options;
    let canSearchAllBranches = false;
    const found = new Map<string, SearchResultRow>();
    try {
      const refs = await readRefs(gitPath, repositoryRoot, signal);
      const drawn = selectRefs(refs, this.filter);
      const undrawn = selectRefs(refs, 'all').filter((ref) => !draws(drawn, ref));
      const searched = allBranches ? [...drawn, ...undrawn] : drawn;
      canSearchAllBranches = !allBranches && (await reachesBeyond(gitPath, repositoryRoot, revisionsOf(undrawn), revisionsOf(drawn), signal));
      const colorRefs = resultRefColorer(refs, drawn);
      this.host.post({ type: 'searchResults', id, rows: [], done: false, canSearchAllBranches });
      const walk = { gitPath, repositoryRoot, revisions: revisionsOf(searched), batchSize: pageSize, signal };
      await searchHistory(compiled, {
        ...walk,
        onMatches: (rows) => {
          for (const row of rows) {
            matches.add(row.hash);
            if (graph) {
              found.set(row.hash, row);
            }
          }
          const results = rows.map((row) => ({ ...row, refs: colorRefs(row.refs) }));
          this.host.post({ type: 'searchResults', id, rows: results, done: false, canSearchAllBranches });
        },
      });
      this.host.post({ type: 'searchResults', id, rows: [], done: true, canSearchAllBranches });
      if (found.size > 0) {
        this.host.post({ type: 'searchGraph', id, rows: await layOutMatches(found, walk, layoutOptions(refs, searched)) });
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (error instanceof RegexTimeoutError) {
        this.postSearchError(id, { regexTooSlow: true }, canSearchAllBranches);
        return;
      }
      this.postSearchError(id, { message: errorMessage(error) }, canSearchAllBranches);
      throw error;
    }
  }

  private postSearchError(id: number, error: SearchError, canSearchAllBranches = false): void {
    this.host.post({ type: 'searchResults', id, rows: [], done: true, error, canSearchAllBranches });
  }
}

/** `read`'s result under `key` in `lists`; a failed read is dropped, so the next asks git again. */
function cached(lists: Map<string, Promise<ComparedFiles>>, key: string, read: () => Promise<ComparedFiles>): Promise<ComparedFiles> {
  const listed = lists.get(key);
  if (listed !== undefined) {
    return listed;
  }
  const files = read();
  files.catch(() => {
    // A cleared list may hold a newer read by now.
    if (lists.get(key) === files) {
      lists.delete(key);
    }
  });
  lists.set(key, files);
  return files;
}

/** The file list `position` shows, as the view addresses it. */
function reviewedOwner({ commit, range, base }: ReviewPosition): FilesOwner | undefined {
  switch (range) {
    case undefined:
      return commit === undefined ? undefined : { hash: commit, ...(base === undefined ? {} : { parent: base }) };
    case 'comparison':
      return base === undefined ? undefined : { left: base, ...(commit === undefined ? {} : { right: commit }) };
    default:
      return { direction: range };
  }
}

/** The subjects of `hashes`, in their order. */
async function readSubjects(gitPath: string, cwd: string, hashes: readonly string[], signal: AbortSignal): Promise<string[]> {
  const output = await runGit(gitPath, cwd, 'log', ['--no-walk=unsorted', '-z', '--format=%s', ...hashes, '--'], signal);
  return output.split('\0');
}

/** The loaded match nearest after or before position `from`. */
function nearestMatch(
  positions: ReadonlyMap<string, number>,
  matches: ReadonlySet<string>,
  from: number,
  direction: JumpToMatchMessage['direction'],
): string | undefined {
  let nearest: string | undefined;
  let nearestAt = direction === 'next' ? Infinity : -1;
  for (const hash of matches) {
    const at = positions.get(hash);
    if (at !== undefined && (direction === 'next' ? at > from && at < nearestAt : at < from && at > nearestAt)) {
      nearest = hash;
      nearestAt = at;
    }
  }
  return nearest;
}

/** The matches as a graph of their own, laid out as `options` lay out the graph. */
async function layOutMatches(found: ReadonlyMap<string, SearchResultRow>, walk: HistoryWalk, options: LaneLayoutOptions): Promise<CommitRow[]> {
  const commits = (await readMatchGraph(new Set(found.keys()), walk)).flatMap(({ id, parentIds }) => {
    const row = found.get(id);
    return row === undefined ? [] : [{ ...row, id, parentIds, references: row.refs }];
  });
  // Without incoming and outgoing changes in the options, the layout adds no changes rows.
  return new LaneLayout(options).append(commits).flatMap((viewModel) => (viewModel.kind === 'HEAD' || viewModel.kind === 'node' ? [commitRow(viewModel)] : []));
}

/** What lays out rows as the graph of `drawn` does: colours, and the current, upstream and base refs. */
function layoutOptions(refs: RepositoryRefs, drawn: readonly HistoryRef[]): LaneLayoutOptions {
  const refsAt = new Map<string, HistoryRef[]>();
  for (const ref of refs.all) {
    const at = ref.revision === undefined ? undefined : refsAt.get(ref.revision);
    if (at !== undefined) {
      at.push(ref);
    } else if (ref.revision !== undefined) {
      refsAt.set(ref.revision, [ref]);
    }
  }
  return {
    colorMap: graphColorMap(refs, drawn),
    currentHistoryItemRef: refs.current,
    currentHistoryItemRemoteRef: refs.upstream,
    currentHistoryItemBaseRef: refs.base,
    findHistoryItem: (id) => {
      const references = refsAt.get(id);
      return references === undefined ? undefined : { id, parentIds: [], references };
    },
  };
}

function commitRow(viewModel: LaneLayoutViewModel<Commit> & { readonly kind: 'HEAD' | 'node' }): CommitRow {
  const { id, subject, references, author, authorDate } = viewModel.historyItem;
  return { hash: id, subject, graph: toRowGraph(viewModel), refs: references, author, authorDate };
}

/** The range of the graph's changes row of `direction`: merge base to upstream, or to the current branch; undefined
 * without that row, or without a graph. */
function rangeIn(graph: HistoryGraph | undefined, direction: ChangesDirection): RangeComparison | undefined {
  const tip = (direction === 'incoming' ? graph?.refs.upstream : graph?.refs.current)?.revision;
  const base = graph?.mergeBase;
  return tip === undefined || base === undefined ? undefined : { commit: tip, base, range: direction };
}

function draws(drawn: readonly HistoryRef[], ref: HistoryRef | undefined): boolean {
  return drawn.some((d) => d.id === ref?.id);
}

/** Upstream `_getGraphColorMap`: current, upstream and base take their ref colours, other drawn refs their lane's. */
function graphColorMap(refs: RepositoryRefs, drawn: readonly HistoryRef[]): Map<string, GraphColor | undefined> {
  const colorMap = new Map<string, GraphColor | undefined>([[refs.current.id, GraphColor.historyItemRef]]);
  if (refs.upstream !== undefined) {
    colorMap.set(refs.upstream.id, GraphColor.historyItemRemoteRef);
  }
  if (refs.base !== undefined) {
    colorMap.set(refs.base.id, GraphColor.historyItemBaseRef);
  }
  for (const ref of drawn) {
    if (!colorMap.has(ref.id)) {
      colorMap.set(ref.id, undefined);
    }
  }
  return colorMap;
}

/** Colours and orders a result's refs as the graph does its rows', but for the lane colours: results have no lanes. */
function resultRefColorer(refs: RepositoryRefs, drawn: readonly HistoryRef[]): (references: readonly CommitRef[]) => CommitRef[] {
  const colorMap = graphColorMap(refs, drawn);
  return (references) =>
    references
      .map((ref) => {
        const color = colorMap.get(ref.id);
        return color === undefined ? ref : { ...ref, color };
      })
      .sort((ref1, ref2) => compareHistoryItemRefs(ref1, ref2, refs.current, refs.upstream, refs.base));
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return false;
    }
    throw error;
  }
}

type Commit = ISCMHistoryItem & {
  readonly subject: string;
  readonly references: readonly CommitRef[];
  readonly author: string;
  readonly authorDate: number;
};

function parseCommits(fields: readonly string[]): Commit[] {
  const commits: Commit[] = [];
  for (let i = 0; i + LOG_FIELDS.length <= fields.length; i += LOG_FIELDS.length) {
    commits.push({
      id: fields[i] ?? '',
      parentIds: parseParentIds(fields[i + 1]),
      subject: fields[i + 2] ?? '',
      references: parseDecorations(fields[i + 3] ?? ''),
      author: fields[i + 4] ?? '',
      authorDate: epochMilliseconds(fields[i + 5]),
    });
  }
  return commits;
}
