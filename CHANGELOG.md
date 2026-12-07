# Release notes

User-visible changes to **dsh-dev-hub**. Dates are in the author's local time zone.

## Unreleased — 2026-11-30

### Added

- **Design confirmation (P0 + P1 gate)**: the chat entry generates an implementation design after the rule-based plan, presents it together with the plan in one confirmation card, stores it in `workflow.design` and provenance, and feeds it into the Context Pack, tech docs and independent review baseline. Required designs cannot start development until confirmed; small changes can skip with a recorded reason.
- **Design fallback**: when the design agent is unavailable, the workstation produces a rule-based design (`degraded: true`) instead of blocking flow creation.
- **Detail page and report**: flow details can review the design summary/change points/compatibility and rollback; reports include a design field and block.
- **Design deviation and change**: when actual changes differ from the confirmed design (undeclared files or out-of-scope changes), the detail page flags it and lets you record a design change (revision+1, invalidates review/test results, then re-verifies).
- **Non-chat entry**: flows can generate/confirm an implementation design from the detail page; legacy flows are not forced.

### Fixed

- Standalone add-project: canceling the folder picker no longer surfaces the raw osascript error (`-128` / user canceled) as a failure.
- Standalone add-project: the "Choose folder" button no longer wraps to two lines.
- Chat user bubbles now follow the brand/theme color (macOS blue in standalone, brand purple in the plugin, darker in dark mode) instead of hardcoded purple.
- Long-running task progress now uses plain language ("Analyzing the repository and preparing clarification round N…" / "Generating the development plan…") instead of internal scheduling copy.
- Design generation: external Claude now runs **without tools** (empty `tools`; older CLIs fall back automatically), with the prompt carrying requirement/plan/candidate-file hit lines instead of letting the model roam the repository. The default timeout is 240s (`DEVHUB_EXTERNAL_DESIGN_TIMEOUT_MS`); rule fallback shows the real reason (e.g. timeout seconds) instead of a generic failure.
- Flow artifacts: analysis reports/context packs/evidence under `.dev-hub` are listed separately as "Flow artifacts" in the flow detail and can be previewed, instead of being invisible because ledger files are excluded from code changes. Both the main ledger and the isolated worktree ledger are scanned.
- Analysis report previews render Markdown (headings/lists/bold/inline code/quotes/code blocks/tables) instead of showing raw `#` and `**`. The renderer never injects HTML; raw tags and `javascript:` links are handled safely.
- More explicit work types: the chat entry offers Auto-detect / read-only analysis / diagnose-fix / feature / refactor, and the plan and flow creation keep that choice. Purely diagnostic descriptions ("analyze and locate the root cause, confirm or eliminate GC") are no longer misclassified as fixes just because they contain weak bug words like "timeout".
- Navigation naming and order: the standalone sidebar and plugin tabs now use "Requirements → Workflows → Sessions → Settings"; "Requirement clarification" is shortened to "Requirements" and "Flows" is renamed "Workflows".
- Sidebar badge semantics: the Workflows badge counts only in-progress/pending flows (completed ones are excluded), explains itself on hover, and hides at zero so it no longer disagrees with the "In progress" count in the top-right.
- Three-level sidebar navigation: project → Workflows → individual flow entries. Clicking an entry opens that flow's detail; clicking "Workflows" returns to the project's workflow list (same path as the home button: clears the current flow and returns to the home list). Up to eight entries are shown, with a +N hint to open the list.
- Claude workflow recovery: when the same sessionId exists as both background and interactive, interactive is preferred so an already-continued session is not reported as blocked; rework from review and stale resumes start a new background session automatically. Manual pushes can be reconciled with「确认已推送」/«Confirm pushed» after checking the remote branch SHA.
- Lost-session handling: the host now marks a Claude CLI session it cannot find as `missing` instead of keeping a waiting/blocked state; the detail page shows "Dev session ended" with a "Continue development" button that creates a new session, rebinds it and sends the current ledger/context. Opening the console first checks the session so it cannot get stuck at `No session matching`.
- Manual terminal continuation: after continuing a Claude session in a system terminal, the detail page offers "Bind terminal session / Use terminal session" to find the running session in the same workspace and rebind it, instead of staying pinned to the stale blocked session.
- Reviewer session integration: external Claude reviewers now use `reviewTranscript` (reading the Claude JSONL by the reviewer sessionId) instead of the DSH `sessionLog`, which made all reviewers show "Failed to read reviewer session". Sessions not yet on disk show "waiting for transcript" rather than an error.
- In-app terminal attach fix: `claude attach` / `--resume` now use the full sessionId (short agents ids fail with `No sessions match`); interactive sessions running in another terminal are detected and the UI offers a new background session instead of attempting to take over the PTY.
- Faster review: the reviewer prompt now carries the current diff, and single-repo Claude reviewers run without tools to avoid three sessions reading 800KB across the repository and exceeding 10 minutes; virtual workspaces keep read-only tools.
- Sidebar selection is mutually exclusive: opening a specific workflow highlights only that entry, not the Workflows group; returning to the list highlights the group only.
- Sidebar selection now follows the actually open flow: when the panel restores a previously opened flow or a flow is opened from the list/detail, the entry highlights again; switching projects away and back also restores it.
- When a project has more than eight workflows, the sidebar's +N control now expands/collapses the remaining entries instead of merely returning to the workflow list.
- The standalone header no longer shows the "All projects · In progress" drawer button; project switching and workflow lists live in the left sidebar, leaving only the home button and guide in the header.
- The flow detail type is now a direct selector. Converting an existing flow to read-only analysis clears current review/test/submission results and the implementation-design binding; flows with commits are rejected and require a new analysis flow.

### Changed

- The direction reviewer prompt now asks whether the implementation deviates from the confirmed design.
- Design fingerprints use a browser-safe stable short hash shared by client and host.

## 0.2.0-beta.1 — 2026-11-27

### Added

- **Standalone Node server**: `devhub` / `devhub serve` / `devhub doctor`, no DSH installation required.
- Standalone browser UI reuses the same React page and workflow core; React is bundled separately.
- A macOS-style first-run guide introduces scope/context/review, checks Claude Code/Node/Git, then lets the user choose a project. Light/dark and reduced-motion are respected.
- Claude Code is the first standalone engine: background sessions, blocked/running state, bridge CLI, external review, local tests and reports.
- Startup token, Host/Origin checks and attachment query token for the standalone server.
- `DEVHUB_HOME` and legacy `~/.dsh/dev-hub` reuse; `devhub serve --home`.
- Single-instance `runtime.json`: repeated starts reuse a healthy instance.
- `npm pack` installs in a clean environment; DSH peer dependencies are optional.
- Standalone E2E with a temporary git repo and fake Claude CLI.
- Standalone quick-start guide.

### Changed

- `createRoutes(ctx)` extracted from the DSH `apply`; both hosts share the same routes.
- `@deepseek-ai/dsh-tools` is optional at import time.
- Standalone defaults to Claude and hides the DSH engine; it does not rewrite the user's DSH profile.

### Boundaries

- v0.1 only gates Claude Code; Codex/Pi paths remain but are not in the release gate.
- No DSH native engine in standalone.
- No Electron shell, auto-update or signed installers yet.

