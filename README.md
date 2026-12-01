# git-graph-sidebar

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
  its `refresh` and `repositoryChanged`. Of the messages it reads `ready`, to post settings, search history and the
  no-repository state, and `search`, to record the search history; `treeFocus` sets a context key and never reaches
  the session. Logs the session's `gitFailed` state.
  Webview strings are localised here (`webviewStrings.ts`, literal `l10n.t` calls for the export tool) and embedded in
  the HTML.
- `src/webview/`: Preact. Renders state, posts intents.
- `src/protocol.ts`: the messages between them. The session validates every webview message, so tests drive it like
  the webview does.

Seam 1 tests drive a graph session through protocol messages against real temp repos; `test/fixture.ts` builds those
repos with fixed authors and dates.

`media/icon.png` is rendered from `media/icon.svg`:
`inkscape media/icon.svg --export-type=png --export-filename=media/icon.png -w 256 -h 256`.

## Keybindings

F7 / Shift+F7 step through a commit's changes across files, only in this extension's diffs. Another extension
binding F7 in every diff (the IntelliJ IDEA Keybindings keymap binds it to `workbench.action.compareEditor.nextChange`,
which stays in one file) can win, since VS Code orders extension keybindings by load. User keybindings always win:

```json
{ "key": "f7", "command": "gitGraphSidebar.nextChange", "when": "isInDiffEditor && resourceScheme == git-graph-sidebar" },
{ "key": "shift+f7", "command": "gitGraphSidebar.previousChange", "when": "isInDiffEditor && resourceScheme == git-graph-sidebar" }
```

## Releasing

Bump `version` in `package.json`, merge, push the tag `v<version>`. `.github/workflows/release.yml` reruns CI, fails
unless the tag matches `version`, then publishes CI's `.vsix` to both stores. One store failed → rerun the failed jobs.

Repository secrets (Settings → Secrets and variables → Actions):

| Secret     | Store                                   | Token                                                                                                                  |
| ---------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `VSCE_PAT` | VS Code Marketplace, publisher `mtunix` | Azure DevOps PAT, organisation "All accessible organizations", scope Marketplace → Manage                              |
| `OVSX_PAT` | Open VSX, namespace `mtunix`            | open-vsx.org access token (needs the Eclipse publisher agreement); once: `npx ovsx create-namespace mtunix -p <token>` |

## License

GPL-3.0-or-later. `src/extension/vendor/git.d.ts` is VS Code's Git extension API (MIT, notice in
`src/extension/vendor/LICENSE.txt`). The lane graph and ref badges are ported from VS Code's Source Control Graph (MIT);
icons are bundled from `@vscode/codicons` (CC BY 4.0). Ported files and licences in
[ThirdPartyNotices.txt](ThirdPartyNotices.txt).
