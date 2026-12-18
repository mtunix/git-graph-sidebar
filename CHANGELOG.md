# Changelog

## 1.0.0 — 2026-12-18

- **Compare** two commits (**Select for Compare**, **Compare with Selected**) or a commit with the working tree
  (**Compare with Working Tree**): a pinned row above the graph, its files diffed and stepped through with `F7`; the
  working-tree side is the editable file. `Delete` on the row closes it.
- **Clear Search** button in the search field.
- **Show in Graph** by key: `Ctrl+Enter` (macOS `Cmd+Enter`) on a Filter-mode result.
- Search all branches finds commits only a detached HEAD reaches.
- Filter-mode search graphs and jumps far down the history stay fast on 100k+ commit repositories.
- Show Hover and `Shift+F10` bring an off-screen focused row into view first.
- High contrast themes mark the file under review and tell the current search match from the others.
- Keyboard: focus stays put after **Show in Graph** and **Search all branches**; row buttons are no longer Tab stops;
  the first `Esc` closes a hover card.
- The HEAD row is semi-bold, as in the built-in graph; an invalid regular expression shows only its reason.
- **Custom keybindings**: the `when` clause for `F7` / `Shift+F7` is now
  `isInDiffEditor && diffEditorOriginalUri =~ /^git-graph-sidebar:/` (see the README). The old
  `resourceScheme == git-graph-sidebar` misses working-tree comparisons.

## 0.0.4 — 2026-12-12

- The commit hover card docks below the list instead of covering rows.

## 0.0.3 — 2026-12-02

- Incoming and outgoing rows expand to the files changed since the merge base.
- Expanded merge commits pick the parent their files, diffs and F7 compare with.
- **Open File History in Git Graph** on a file or folder.
- **Reveal Line in Git Graph** scrolls to the commit that last changed the cursor's line.
- Follows `scm.graph.badges`, `scm.graph.showIncomingChanges`, `scm.graph.showOutgoingChanges` and `scm.compactFolders`.
- A failed git read keeps the loaded graph and offers a retry.
- Regex searches run off the extension host and stop on a catastrophic pattern.

## 0.0.2 — 2026-12-01

- Marketplace listing.

## 0.0.1 — 2026-12-01

First release: commit graph in the sidebar with lanes, ref badges and incoming/outgoing markers; ref filter; infinite
scroll; inline commit expansion with list/tree files; read-only diffs; F7 stepping across a commit's files; search with
Filter and Highlight modes; row menus with Open on Remote; keyboard navigation and screen-reader tree; Activity Bar
location setting.
