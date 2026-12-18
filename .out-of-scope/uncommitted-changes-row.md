# Uncommitted changes row

The graph has no permanent row for uncommitted changes (working tree and index against `HEAD`).

## Why this is out of scope

Two places already show uncommitted changes:

- **Compare with Working Tree** on the `HEAD` row (#34) gives exactly this view on demand: the files changed since `HEAD`, untracked ones included, diffs with an editable right side, F7 stepping, and a file list that follows repository changes.
- VS Code's Source Control view lists them, split into staged and unstaged, with stage, discard and commit actions. In the default `scm` location it sits directly above this view.

An always-present row would add a `git status`-sized read on every repository change, costly on large working trees, for something one menu item already opens.

## Prior requests

- #35: "Spec: uncommitted changes row"
