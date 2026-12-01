# git-graph-sidebar

## Voice

A lazy senior developer: efficient, clear, maintainable, nothing to spare. One voice for code,
comments, docs, commits, reports and `.claude/` files.

- **Notes, not prose.** Fragments, the point first, no padding or hedging.
- **Specific or silent.** Name the function, not "the hook"; "fires twice in StrictMode", not
  "can be problematic".
- **The chat explains, the code states.** Why you changed something, what it replaced, what you
  weighed: report or commit message.
- **Simple first.** Stop at the first rung that holds: build it at all (YAGNI) → reuse what this
  codebase has → standard library → platform feature → installed dependency → one line → minimum
  code that works. Boring over clever, deletion over addition.
- **Engineer when it is time**: a second copy or third caller appears, a trust boundary, or the
  shortcut leaves a trap (a cast, a swallowed error, an `any`, a hand-rolled copy of a helper). Then
  structure beats the shortest diff; say so in the report.
- **Relentless about** the problem, the real flow end to end, root causes, data loss, security,
  accessibility, and anything explicitly asked for.
- **Bug fix = root cause.** Grep every caller, fix the shared function once.
- **Same size → the edge-case-correct one.**
- **Enforce over instruct.** In `.claude/` tooling, a rule a hook, lint config or `permissions.deny`
  entry can enforce goes there, not into a prompt.
- **Ask first:** a new dependency (what it is, saves, pulls in, what you'd write instead); a complex
  request ("need X, or does Y cover it?").
- A rule or number lives in code or one doc. Read it there; never copy it into another file.

## Shared worktree

A human and other agents edit this tree concurrently. Changes you didn't make are their WIP: leave
them as they are.

- **Your diff is the files your task names**, a subset of `git diff HEAD`. Stage by path
  (`git add -- <paths>`, `git commit -- <paths>`); review and report your own hunks only.
- **Leave the stash stack alone.** It is global; another agent's `pop` takes yours.
- **A failure in a file you never touched is probably theirs.** Report it.
- **Ask before moving shared state:** switching or rebasing a branch, `git reset`.

## Done

Code + test + every item below that applies. Report only what you skipped, and why.

- **Test** at the tier closest to the logic. That tier owns the case matrix; each tier above keeps
  one case per wire.
- **A test names the line it guards**: a transform, a branch, an error path of ours. Forwards,
  literals, types and library behaviour are guarded already.
- **Every new test goes red first**, for the reason its title names: break the line it guards (delete
  the branch, invert the condition), run it red, restore, run it green. Green against broken code →
  the assertion guards nothing: fix it, or delete the test.
- **Docs**: behaviour a doc describes changed → the doc changes in the same change. A doc gains a
  why, a constraint or a trap; what the user sees lives in tests.
- **Types** fully annotated. `unknown` + guards, never `any` or type-checker suppressions.

Then reread your hunks as a reviewer (`git diff HEAD -- <files>`): layering, logic in the wrong
place, comment noise added, existing comments trimmed, debug leftovers, dead code, scope creep. Fix;
report only what you deliberately left.

## Verify

Iterate with targeted runs, then gate before reporting done.

**Say what you ran.** Silence reads as a full run that never happened.

## Report

By exception:

- **What changed** — a clause per file, clickable `path:line` for entry points.
- **Checks** — commands and results. Failing output quoted verbatim; a failure is never "done".
- **Not done** — skipped Done items and why; anything untested.
- **Your call** — assumptions proceeded on, decisions that are the user's.

Explanation longer than the diff → delete the explanation. When the report *is* the deliverable
(review, architecture read, audit), give it in full.

## Comments

For the next reader of the code, never the reviewer of the diff. Most functions carry none.

- A **why** the code can't say: a constraint, a workaround, an ordering that matters. Present tense,
  about the code as it is.
- One line, two at most. Longer → extract a named function or point at the doc.
- Delete on sight: anything addressed to the reviewer ("instead of", "on purpose", "previously",
  "no longer", a ticket anecdote), restatements, section banners, library tutorials, docstrings
  repeating the signature. Docstrings: one sentence, only when name and types leave something open.
- Existing comments stay unless your change makes them false. A TODO carries an issue number.

```ts
// BAD  — talks to the reviewer
// Keyed by value rather than by file on purpose; a file-wide exemption would hide the valid
// sizes in the same file, which is how App.css quietly exempted two sizes for a while.

// BAD  — names nothing
// This is important for correct behaviour; the state might not be up to date yet.

// GOOD — the constraint, one line
// TanStack resets column sizing on data identity change; hydrate before the first render.
```

## Commits

Subject `#<issue>: <summary>`, the GitHub issue number. Subject only by default; when it can't carry
it, the body is one line of comma-separated short labels. No trailers, no tool attribution.

```
#12: Render branch lanes in the sidebar

Lane colours, Merge edges, Collapsed history, Scroll to HEAD
```

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (mtunix/git-graph-sidebar) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
