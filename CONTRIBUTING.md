# Contributing

## Documentation

Use this index to find the right documentation quickly:

- LLM onboarding: [CLAUDE.md](CLAUDE.md)
- Agent skill configuration (issue tracker, triage labels, domain docs): [docs/agents/](docs/agents)

## Development

Node, npm, git.

| Script               | Does                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `npm run build`      | esbuild bundles into `dist/`                                                             |
| `npm run lint`       | ESLint, including the layer import rules                                                 |
| `npm run typecheck`  | `tsc` for core, glue and tests, then for the webview                                     |
| `npm test`           | Vitest unit and Seam 1 tests against real temp git repos                                 |
| `npm run test:smoke` | builds, downloads VS Code into `.vscode-test/`, runs `test/smoke/` (needs a display; CI uses `xvfb-run`) |
| `npm run package`    | `.vsix` via vsce                                                                         |

Layers:

- `src/core/`: graph session and review navigator. No `vscode`; owns git and view state.
- `src/extension/`: `vscode` glue. Forwards webview messages, and row menu commands as messages, to the session; calls
  its `refresh`, `repositoryChanged`, `showChanges`, `showReviewPosition`, `revealCommit` and, for the ref filter
  picker, `readRefs`. Posts `settings`, `searchHistory`, `showHover`, `showSearch` and the no-repository state itself.
  Of the messages it reads `ready`, to post settings, search history, the no-repository state and to run a command's
  pending `showSearch` or `revealCommit` (after the session took `ready`), and `search`, to record the search history;
  `treeFocus` sets a context key and never reaches the session. Logs the session's git failures (`gitFailed`,
  `gitError`).
  Webview strings are localised here (`webviewStrings.ts`, literal `l10n.t` calls for the export tool) and embedded in
  the HTML.
- `src/webview/`: Preact. Renders state, posts intents.
- `src/protocol.ts`: the messages between them, and what every layer reads alike (`filesOwner`, `shortHash`). The session
  validates every webview message, so tests drive it like the webview does.

Seam 1 tests drive a graph session through protocol messages against real temp repos; `test/fixture.ts` builds those
repos with fixed authors and dates.

`node scripts/big-repo.mjs <new dir>` builds a large repository, the same every run, to time the graph session against.
Without a commit-graph file, `git log --topo-order` reads the whole history before the first page; `git gc` writes one,
so time with and without `git commit-graph write --reachable`.

`media/icon.png` is rendered from `media/icon.svg`:
`inkscape media/icon.svg --export-type=png --export-filename=media/icon.png -w 256 -h 256`.

## Releasing

Bump `version` in `package.json` on `dev` and push. CI's run for that commit uploads the `.vsix` as the `vsix` artifact
(`gh run download <run-id> -n vsix`; GitHub keeps it 90 days, Actions → CI → Run workflow builds one for any ref).
Upload it by hand to the VS Code Marketplace (publisher `mtunix`) and Open VSX (namespace `mtunix`), fast-forward
`master`, tag `v<version>` and attach the `.vsix` to its GitHub release.

## Vendored code

`src/extension/vendor/git.d.ts` is VS Code's Git extension API (MIT, notice in `src/extension/vendor/LICENSE.txt`).
