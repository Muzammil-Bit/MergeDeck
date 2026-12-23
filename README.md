<p align="center">
  <img src="docs/icon.png" width="112" alt="">
</p>

<h1 align="center">Merge Deck</h1>

<p align="center">
  A fast, calm Git client for work that spans more than one repository.
</p>

![All changes of a project in one list, with one message for three repositories and single lines picked for the commit](docs/screenshots/changes.webp)

One feature often touches the app, the API and the website. Most Git clients show you one repository at a time, so you switch windows, repeat the same commit message and hope that no push was forgotten.

Merge Deck puts those repositories into one project. You see every branch, change and unpushed commit together, and you can act on all of them at once.

## Why Merge Deck

### One feature, one commit message

Work in one repository at a time, or choose **All repositories** to see every change in one list. There you write the message once and commit in every repository that has something ready. Push all and pull all work the same way. Repositories that need a decision from you are named, not guessed at.

### Commit exactly what you mean

Every change is ticked from the start, and a symbol shows whether a file is new, modified, renamed or deleted. Untick files, or click line numbers to leave out single lines. Keep the fix, leave the experiment for later, and never open a staging prompt again.

### See both sides of a change

Open repositories next to each other and check that the endpoint and the button calling it agree. Drag them into any layout you like.

![The API and the web app open next to each other in the light theme](docs/screenshots/side-by-side.webp)

### Switch branches together

If a branch exists in several repositories, one click moves all of them. If one cannot switch, none of them do, so you never end up halfway.

![The branch menu offering to switch several repositories at once](docs/screenshots/branches.webp)

### A history you can work with

Read one history or all of them in one list, where the same change in several repositories is one entry. Search by message, author or hash, and compare branches. Drag commits to reorder them, squash them, or copy them to another branch.

![The history of a whole project, with a commit that was made in three repositories](docs/screenshots/history.webp)

### Pull requests that belong together

See the open pull requests of every repository with their reviews, checks and policies, on Azure DevOps and GitHub. Open one for each repository on the same branch in a single step, and they link to each other. Approve, merge, or let them merge by themselves once everything is done.

### Always know the next step

With nothing left to commit, Merge Deck offers what makes sense now: pull, push, publish the branch or look for new commits. Your editor, terminal, folder, website and stashes are one click away.

![A repository without changes offering to pull two commits, with links to the editor, folder, terminal, website and stashes](docs/screenshots/next-step.webp)

### Room for mistakes

Undo the last commit, a discard or a reset. Resolve merge conflicts one at a time and reopen a file if you chose wrong.

## Built to stay out of the way

- **Quick with big diffs.** Only the lines on screen are drawn, however long the file is.
- **Always current.** Changes from your editor or terminal show up by themselves.
- **Made for the keyboard.** <kbd>⌘K</kbd> finds any action or setting, <kbd>⌘P</kbd> any repository, <kbd>⌘B</kbd> any branch and <kbd>⌘L</kbd> any file or commit in the list.
- **Your own Git.** It uses the Git you have installed, with your hooks, credentials and settings.
- **No account.** Your code goes only to your own remotes. Pull requests and the search for repositories to clone ask Azure DevOps or GitHub directly. To show profile pictures in repositories on GitHub, the history asks GitHub using the email addresses of commit authors. You can turn that off in the settings.

It also covers stashes, tags, worktrees, rebasing, image diffs, Git LFS, co-authors, and light and dark themes.

## Install

Merge Deck is an early alpha. It is developed on macOS, so expect rough edges on Windows and Linux. You need [Git](https://git-scm.com).

Download the file for your system from [Releases](https://github.com/Muzammil-Bit/MergeDeck/releases). The alpha is not signed by a registered developer, so macOS and Windows warn you the first time.

- **macOS** (`.dmg`): drag Merge Deck to Applications and open it. When macOS blocks it, go to **System Settings > Privacy & Security** and choose **Open Anyway**.
- **Windows** (`.exe`): run the installer. If Windows protects your PC from it, choose **More info**, then **Run anyway**.
- **Linux** (`.deb` or `.AppImage`): needs a system about as new as Ubuntu 24.04. Install the `.deb` with `sudo apt install ./<file>.deb`, or make the `.AppImage` executable and run it.

Not ready to open your own work? Choose **Try a sample project** on the first screen. It never touches your files.

## Build it yourself

You need [Git](https://git-scm.com), [Node.js](https://nodejs.org) 22.18 or newer, [Rust](https://rustup.rs) 1.92 or newer, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/Muzammil-Bit/MergeDeck.git
cd MergeDeck
npm install
npm run desktop
```

For an optimised build, run `npm run desktop:build`. The app ends up in `src-tauri/target/release`.

## Signing in to Azure DevOps and GitHub

Usually there is nothing to do. Merge Deck tries these in order:

1. An access token you saved in **Pull requests**. It is kept in the password store Git uses.
2. The command line tools: `az login` for Azure DevOps, or the `AZURE_DEVOPS_EXT_PAT` variable, and `gh auth login` for GitHub.
3. The password or token Git uses for the remote.

If Git has no sign-in of its own for an `https` remote, it borrows one of the first two to fetch and push. Requests to the websites need `curl`, which macOS and Windows include.

## Signing in to other servers

Fetching, pulling, pushing and cloning work with any Git server, including one you host yourself. When it needs a user name and password, Merge Deck asks for them and carries on. If the server refuses them, it asks again.

Git saves a working sign-in in its password store. Without a store, Merge Deck remembers it until you close the app.

## If something goes wrong

**Help > Show Log File** opens a list of recent problems. It stays on your computer, and passwords in addresses are left out.

## Development

Merge Deck is a [Tauri](https://tauri.app) app: React and TypeScript draw the interface, and Rust runs Git. The types in `src/data/api.ts` mirror what Rust sends, so change both together.

| Command | What it does |
| --- | --- |
| `npm run desktop` | Starts the app and reloads it as you edit |
| `npm run dev` | Opens the interface with sample data in a browser |
| `npm run typecheck` | Checks the types of the interface |
| `npm test` | Checks the types, builds the interface and runs its tests |
| `cargo test` | Tests the Git backend. Run it in `src-tauri` |
| `npx tauri build` | Builds an app and an installer |
| `npm run bench` | Measures start-up, file switching and memory |
| `npm run screenshots` | Takes the pictures on this page again. It needs Google Chrome |

### Releases

A tag such as `v0.2.0` builds the app for macOS, Windows and Linux and adds the installers to a draft release on GitHub. It has to match the version in `src-tauri/tauri.conf.json`. A version such as `0.2.0-alpha.1` becomes a pre-release. To only try the build, start the **Release** workflow by hand and download the installers from the run.

To sign and notarise the Mac app, add these secrets to the repository: `APPLE_CERTIFICATE` (a Developer ID certificate as base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password) and `APPLE_TEAM_ID`.

## License

Merge Deck is released under the [MIT License](LICENSE).

<sub>The project and people in the screenshots are made up.</sub>
