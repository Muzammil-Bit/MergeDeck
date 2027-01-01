<p align="center">
  <img src="docs/icon.png" width="112" alt="">
</p>

<h1 align="center">Merge Deck</h1>

<p align="center">
  A fast, calm Git client for work that spans more than one repository.
</p>

![All changes of a project in one list, with one message for three repositories and single lines picked for the commit](docs/screenshots/changes.webp)

One feature often touches the app, the API and the website. Merge Deck puts those repositories into one project, so you see every branch, change and unpushed commit together and can act on all of them at once.

## Install

Merge Deck is an early alpha, developed on macOS. Expect rough edges on Windows and Linux. You need [Git](https://git-scm.com).

Get the file for your system from the [latest release](https://github.com/Muzammil-Bit/MergeDeck/releases/latest). The app is not signed by a registered developer, so macOS and Windows warn you the first time.

- **macOS:** open the `.dmg` and drag Merge Deck to Applications. If macOS blocks it, choose **Open Anyway** in **System Settings > Privacy & Security**.
- **Windows:** run the `.exe`. If Windows blocks it, choose **More info**, then **Run anyway**.
- **Linux:** install the `.deb`, or make the `.AppImage` executable and run it. You need Ubuntu 24.04 or a system about as new.

To look around first, choose **Try a sample project**. It never touches your files.

## What it does

### One feature, one commit message

See the changes of all repositories in one list. Write the message once and commit, push or pull everywhere. Untick the files or single lines you want to leave out.

### See both sides of a change

Open repositories next to each other and check that the endpoint and the button calling it agree.

![The API and the web app open next to each other in the light theme](docs/screenshots/side-by-side.webp)

### Switch branches together

One click moves every repository that has the branch. If one cannot switch, none of them do.

![The branch menu offering to switch several repositories at once](docs/screenshots/branches.webp)

### One history

The same change in several repositories is one entry. Search, compare branches, and drag commits to reorder, squash or copy them.

![The history of a whole project, with a commit that was made in three repositories](docs/screenshots/history.webp)

### Always know the next step

The sidebar names the branch of every repository and shows which ones have commits to pull. With nothing left to commit, one big key pulls, pushes or publishes. The smaller ones open the repository in your editor, file manager, terminal or browser.

![A repository without changes, with a large key to pull two commits and smaller ones for the editor, Finder, the terminal and GitHub](docs/screenshots/next-step.webp)

### And the rest

- **Pull requests** on Azure DevOps and GitHub: open one per repository in a single step, then review and merge them in the app.
- **Undo** for commits, discards, resets, merges, rebases, squashes and copied commits.
- **Merge a branch** from the branch menu. It says beforehand which files will conflict.
- **Merge conflicts** resolved one at a time in the app, or in your own editor.
- **Keyboard first:** <kbd>⌘K</kbd> finds any action or setting.
- **Your own look:** light or dark, the size of everything, and the font your code is shown in.
- **Your own Git,** with your hooks, credentials and settings.

## Signing in

Merge Deck uses the sign-in Git already has, and asks when a server needs a password. For pull requests it also uses `az login` and `gh auth login`, or an access token you save in **Pull requests**.

## Privacy

There is no account and no telemetry. Your code goes only to your own remotes. Pull requests and the search for repositories to clone ask Azure DevOps or GitHub directly. To show profile pictures, the history sends the email addresses of commit authors to GitHub for repositories hosted there. Merge Deck also looks on GitHub for new versions of itself and downloads them. You can turn both off in the settings.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.18 or newer, [Rust](https://rustup.rs) 1.92 or newer, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/Muzammil-Bit/MergeDeck.git
cd MergeDeck
npm install
npm run desktop
```

Run the tests with `npm test`, and with `cargo test` in `src-tauri`.

## License

[MIT](LICENSE)
