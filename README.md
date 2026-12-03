<p align="center">
  <img src="build/egomemo.icon/Assets/egomemo-icon-original.png" alt="egomemo app icon" width="96" />
</p>

<h1 align="center">egomemo</h1>

<p align="center"><strong>Write specs without switching apps.</strong></p>

<p align="center">
  <a href="https://github.com/seiyaosawa/egomemo-oss/releases/latest"><strong>Download for Mac</strong></a>
  · <a href="#build-from-source">Build from source</a>
  · <a href="docs/guide.md">User and development guide</a>
</p>

<p align="center">
  <img src="docs/assets/egomemo-demo.gif" alt="15-second demo: write a Markdown spec, open HTML, a terminal, and a Mermaid flowchart, then edit the spec with PDF and image references visible in five panes" />
</p>

Writing a spec often means jumping between a note, a PDF, a screenshot, and a Mermaid diagram. egomemo is a local-first Mac note app that keeps them together, so you can check a reference without leaving the note you’re writing.

## What you can do

- **Write right away.** Markdown formatting appears as you type. Switch any pane to source view when you want to edit the markup directly.
- **Put references beside your notes.** Open PDFs, images, Mermaid diagrams, static HTML, and a terminal in up to five panes per tab. Drag panes to rearrange them.
- **Find things later.** Organize notes with folders, bookmarks, and full-text search. Start with a template or link to a specific passage in another note.

Your notes are stored on your Mac. Imported files are copied into the app, so editing them leaves the originals untouched. You can export notes as `.md` files.

## Install

**For Apple Silicon Macs (M1 or newer).** You don’t need Node.js or Xcode to use the prebuilt app.

1. Download **`egomemo-*-arm64.dmg`** from [GitHub Releases](https://github.com/seiyaosawa/egomemo-oss/releases/latest).
2. Open the DMG and drag **egomemo** into **Applications**.
3. Open egomemo from Applications. Press **⌘N** for a new note or **⌘P** to find a file.

> The distributed DMG is not notarized by Apple. If macOS blocks it on first launch, make sure it came from the official GitHub Releases page and follow [Apple’s instructions](https://support.apple.com/en-us/102445): dismiss the alert, then go to **System Settings → Privacy & Security → Open Anyway** and confirm. You can also build it yourself using the steps below.

<a id="from-source"></a>

## Build from source

Requirements: an Apple Silicon Mac, Node.js 24.22 or newer in the 24.x series, pnpm 11.25.0, and an Xcode version that supports Icon Composer assets.

Clone this repository, or choose **Code → Download ZIP** and extract it. In the folder containing `package.json`, run:

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dist:mac
```

The DMG is created in `release/`. You don’t need a paid Apple Developer Program membership to build it on your own Mac. See the [user and development guide](docs/guide.md) for more details and test commands. For distribution notes, see the [v1.0.0 release notes](docs/releases/v1.0.0.en.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report a bug or submit a change.

## License

Created by [@seiyaosawa](https://github.com/seiyaosawa).

The source code is licensed under [GPLv3](LICENSE). See [BRANDING.md](BRANDING.md) for the official name and icon, and [THIRD-PARTY.md](THIRD-PARTY.md) for bundled dependency notices.

<p align="right"><sub><a href="README.ja.md">日本語</a></sub></p>
