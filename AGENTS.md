# Merge Deck

Merge Deck is a fast, calm Git client for work that spans more than one repository. It is a [Tauri](https://tauri.app) desktop app: React and TypeScript draw the interface, and Rust runs the user's own Git.

The goal is the fastest UX and a clean UI that doesn't overload the user. See [README.md](README.md) for what the app does and how to set it up.

## What we never compromise on

1. **Never lose someone's work.** Destructive actions can be undone, or ask first when they can't be. Refuse and explain rather than guess.
2. **Stay fast.** Big diffs, long histories and many repositories must stay smooth. Draw only what is on screen, don't block the interface on Git, and avoid extra Git processes.
3. **Several repositories are the normal case.** An action on a group names the repositories it couldn't handle. Switching branches moves all of them or none.
4. **Stay calm.** Show what matters now. Before adding a button, setting or dialog, look for a way to do without it.
5. **Keep code private.** There is no account and no telemetry. Code goes only to the user's own remotes. Ask before adding any network request.

## How we work

We like ambitious ideas, simple systems and software that feels obvious. Find the real constraint, then build the smallest thing that makes the correct behavior unsurprising. Don't keep complexity because it already exists, and don't add machinery because it looks impressive. Fight scope creep.

These are good defaults, not hard rules, and the developer can override them. If a rule fights the task, say so and get approval before breaking it.

## Three ways to hurt yourself

1. **Testing on real repositories.** `npm run desktop` opens the developer's real project list, and its actions change real repositories. Use the sample project or a throwaway repository for anything that changes Git state. Never edit or clean up the app's data folder.
2. **Changing one side of the API.** `src/data/generated.ts` is written by `cargo test` from the Rust types, so never edit it. After changing a type that crosses over, run `cargo test types` twice (the first run writes the file and fails), then `npm run typecheck`. Which answer belongs to which request is still written by hand in `src/data/api.ts`, following `dispatch` in `src-tauri/src/api.rs`.
3. **Renaming leftover "Relay" names.** Relay is the app's old name. The identifier `app.relay.git` decides where the project list is saved, so changing it makes users' projects seem to disappear. Leave these names alone unless asked to migrate them.

Also, never kill processes by name or pattern. Stop only what you started.

## Check every surface

A change that works where you tested it is often missing somewhere else. Before calling it done, check what applies:

- **Entry points:** the menu bar, the ⌘K palette, shortcuts, context menus and buttons. App-wide commands belong in `src/app/commands.ts`, which feeds the menu bar, palette and shortcuts.
- **Repositories:** one, several, and none. Also a detached HEAD, no commits yet, no remote, and a merge or rebase in progress.
- **Sample project:** `src/data/sample.ts` stands in for Rust. Support new requests there, or turn the action off.
- **Way back:** every way in needs a way out. Destructive actions usually belong in `src-tauri/src/undo.rs`.
- **Appearance:** light and dark themes, narrow windows, long names, keyboard use and reduced motion.
- **Systems:** macOS is the main one, but don't break Windows or Linux. Mind paths, shells and ⌘ versus Ctrl.
- **README:** update it when a change makes it wrong.

## Verifying

GitHub runs the tests on Linux for every pull request. The app is mainly used on macOS, so run them there as well.

- While working, run `npm run typecheck` or a single Rust test with `cargo test <name>` in `src-tauri`.
- Before calling code work done, run both `npm test` and `cargo test`. They don't depend on each other, so run them at the same time. Changes to docs alone need neither.
- `tests/desktop.mjs` and `tests/editor.mjs` test the built app in `dist`. Run `npm run build` first if you run them directly.
- For performance work, run `npm run bench` before and after, with nothing else running.
- Look at visible changes in the real interface. `npm run dev` opens it with sample data in a browser.
- Add a test when it protects behavior that could plausibly break again, and prefer extending an existing file. Wait for a condition, never a fixed time. Rust tests use throwaway repositories.
- Report what you ran and what you couldn't check.

## Where code lives

- `src/app`: the app shell, actions, commands and workspace layout. `App.tsx` puts together what the other files do
- `src/data`: the connection to Rust, API types, sample data, settings and caches
- `src/diff`: parsing, drawing and highlighting diffs, and resolving conflicts
- `src/sidebar`, `src/topbar`, `src/dialogs`: code for each area of the screen
- `src/ui`: small pieces shared between areas
- `src/styles/app.css`: all styles and theme colors
- `src-tauri/src`: the Git backend, by topic. `git.rs` runs Git, `hosting.rs` talks to Azure DevOps and GitHub, `api.rs` receives requests, `task.rs` handles progress and cancelling
- `tests`: interface tests. Backend tests are mostly in `src-tauri/src/tests.rs`

## Taste

- Git logic belongs in Rust. Only repository IDs cross over in Git requests; Rust owns the paths.
- Run Git through the helpers in `git.rs`, not a new `Command`.
- Prefer inferred types over annotations, and avoid `any`.
- Comment only what the code can't show, such as a constraint or a quirk of Git or the system. Keep it short.
- React effects are for syncing with external systems. Derive values while rendering and act in event handlers.
- Use the color variables in `app.css` instead of fixed colors.
- No all-caps headings or labels. No looping animations, except a small spinner while something is running.
- Write interface text in plain words. Say what happened and what to do next.
- Ask before adding a dependency.

## Git and docs

- Commit, push or open a PR only when asked. One request is one PR.
- Use conventional titles in plain language: `fix(menus): open at full height`.
- In a PR, give the problem, the fix and how you checked it. Add before and after images for visible changes.
- Don't commit plans, research notes or scratch files.
- Don't document what the code already shows. When a documented decision changes, rewrite the text instead of adding to it.
