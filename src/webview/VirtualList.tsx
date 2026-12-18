import { Fragment, type ComponentChildren, type HTMLAttributes, type JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { revealScrollTop, rowWindow, type RevealAlign } from './rowWindow';

const OVERSCAN_ROWS = 10;
/** Rows left below the viewport when the next page is requested. */
const PREFETCH_ROWS = 100;

export interface RowReveal {
  readonly key: string;
  readonly align: RevealAlign;
  /** Called with the row's element once it renders. */
  readonly onShown?: (row: HTMLElement) => void;
}

export interface VirtualListProps<T> {
  readonly items: readonly T[];
  readonly rowHeight: number;
  readonly itemKey: (item: T) => string;
  /** One `<li>`, `rowHeight` tall, with the id `virtualRowId(index, idPrefix)`. */
  readonly renderItem: (item: T, index: number) => ComponentChildren;
  /** Called once per `items` while the viewport is near the end; undefined once nothing more will load. */
  readonly onNearEnd: (() => void) | undefined;
  /** Applied whenever items change until the user scrolls: later pages extend the reach, restored file rows shift it. */
  readonly restoreScrollTop: number | undefined;
  readonly onScroll?: (scrollTop: number) => void;
  /** Each new object scrolls the item with this key into view, ending any restore. */
  readonly reveal?: RowReveal | undefined;
  /** Each new object scrolls to `top`, ending any restore. */
  readonly scrollTo?: { readonly top: number } | undefined;
  /** Spread onto the `<ul>`, e.g. the tree role and its key handling. */
  readonly listAttributes?: Omit<HTMLAttributes<HTMLUListElement>, 'class' | 'style'>;
  /** The `<ul>`'s active descendant while rendered. */
  readonly activeIndex?: number;
  /** Tells the rows' ids apart from another list's on the page. */
  readonly idPrefix?: string;
  /** Below the last item, scrolling with the list. */
  readonly footer?: ComponentChildren;
}

export function virtualRowId(index: number, prefix = 'row'): string {
  return `${prefix}-${String(index)}`;
}

/** A scrolling list that renders only the rows in view, each `rowHeight` tall. */
export function VirtualList<T>({
  items,
  rowHeight,
  itemKey,
  renderItem,
  onNearEnd,
  restoreScrollTop,
  onScroll,
  reveal,
  scrollTo,
  listAttributes,
  activeIndex = -1,
  idPrefix,
  footer,
}: VirtualListProps<T>): JSX.Element {
  const container = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const pendingRestore = useRef(restoreScrollTop);
  const restoredTo = useRef<number>(undefined);
  const requestedFor = useRef<readonly T[]>(undefined);

  useLayoutEffect(() => {
    const element = container.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setViewportHeight(element.clientHeight);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const element = container.current;
    const target = pendingRestore.current;
    if (element === null || target === undefined || items.length === 0) {
      return;
    }
    // The user scrolled and its scroll event is still queued.
    if (restoredTo.current !== undefined && element.scrollTop !== restoredTo.current) {
      pendingRestore.current = undefined;
      return;
    }
    element.scrollTop = target;
    restoredTo.current = element.scrollTop;
    setScrollTop(element.scrollTop);
  }, [items]);

  // Only a reveal made while mounted scrolls: later pages must not pull the view back, nor a remount skip the restore.
  const revealedAtMount = useRef(reveal);
  /** `checked`: its row was looked for once, in the pass that scrolled. */
  const awaitingShown = useRef<{ readonly reveal: RowReveal; checked: boolean }>(undefined);
  useLayoutEffect(() => {
    const element = container.current;
    awaitingShown.current = undefined;
    if (element === null || reveal === undefined || reveal === revealedAtMount.current) {
      return;
    }
    const index = items.findIndex((item) => itemKey(item) === reveal.key);
    if (index < 0) {
      return;
    }
    pendingRestore.current = undefined;
    element.scrollTop = revealScrollTop(index, element.scrollTop, element.clientHeight, rowHeight, reveal.align);
    setScrollTop(element.scrollTop);
    awaitingShown.current = { reveal, checked: false };
  }, [reveal]);

  // After the reveal effect: a row already rendered is shown in the same pass, one scrolled in from outside the window a pass
  // later. Not shown by then, the key left the rows (a reload): a later pass would call `onShown` long after the request.
  useLayoutEffect(() => {
    const awaiting = awaitingShown.current;
    if (awaiting?.reveal.onShown === undefined) {
      return;
    }
    const row = document.getElementById(virtualRowId(items.findIndex((item) => itemKey(item) === awaiting.reveal.key), idPrefix));
    if (row === null && !awaiting.checked) {
      awaiting.checked = true;
      return;
    }
    awaitingShown.current = undefined;
    if (row !== null) {
      awaiting.reveal.onShown(row);
    }
  });

  const scrolledToAtMount = useRef(scrollTo);
  useLayoutEffect(() => {
    const element = container.current;
    if (element === null || scrollTo === undefined || scrollTo === scrolledToAtMount.current) {
      return;
    }
    pendingRestore.current = undefined;
    element.scrollTop = scrollTo.top;
    setScrollTop(element.scrollTop);
  }, [scrollTo]);

  const { start, end, rowsBelow } = rowWindow(scrollTop, viewportHeight, rowHeight, items.length, OVERSCAN_ROWS);

  useEffect(() => {
    if (onNearEnd !== undefined && viewportHeight > 0 && rowsBelow < PREFETCH_ROWS && requestedFor.current !== items) {
      requestedFor.current = items;
      onNearEnd();
    }
  }, [items, onNearEnd, rowsBelow, viewportHeight]);

  return (
    <div
      class="rows"
      ref={container}
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        setScrollTop(top);
        // A scroll the restore didn't make is the user's: it ends the restore.
        if (top !== restoredTo.current) {
          pendingRestore.current = undefined;
        }
        if (pendingRestore.current === undefined) {
          onScroll?.(top);
        }
      }}
    >
      <ul
        {...listAttributes}
        class="rows-content"
        style={{ height: `${String(items.length * rowHeight)}px`, paddingTop: `${String(start * rowHeight)}px` }}
        aria-activedescendant={activeIndex >= start && activeIndex < end ? virtualRowId(activeIndex, idPrefix) : undefined}
      >
        {items.slice(start, end).map((item, i) => (
          <Fragment key={itemKey(item)}>{renderItem(item, start + i)}</Fragment>
        ))}
      </ul>
      {footer}
    </div>
  );
}
