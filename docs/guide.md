# egomemo user and development guide

[日本語版](guide.ja.md) · [Project README](../README.md)

egomemo is a local note app for Apple Silicon Macs. It saves Markdown as standard UTF-8 files and lets you arrange notes, reference files, and terminals in workspace tabs. You can choose, edit, search, view, and export files offline.

## Install on an Apple Silicon Mac

1. Download the latest `egomemo-*-arm64.dmg` from [GitHub Releases](https://github.com/seiyaosawa/egomemo-oss/releases/latest).
2. Open the DMG and drag `egomemo.app` into **Applications**.
3. Open egomemo from Applications. You don't need a terminal or Node.js for everyday use.

The distributed DMG is not notarized by Apple. If macOS blocks it on first launch, verify that you downloaded it from the official Releases page and consult [Apple's instructions](https://support.apple.com/en-us/102445): dismiss the alert, then go to **System Settings → Privacy & Security → Open Anyway** and confirm. If you'd rather not open that build, you can build the application from source.

The v1.0.0 download shows some menus in Japanese. If you build from the current main branch, you can choose English or Japanese under **Settings → General → Language**, then select **Save**.

## Build from source

You need an Apple Silicon Mac, Node.js 24.x (24.22 or newer), pnpm 11.25.0, and a version of Xcode that can build Icon Composer `.icon` assets. The first installation needs internet access to download dependencies and Electron.

Clone the repository, or select **Code → Download ZIP** and extract it. In the directory containing `package.json`, run:

~~~sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dist:mac
~~~

The build creates arm64 DMG and ZIP files in `release/`. You don't need a paid Apple Developer Program membership to build the app for your Mac. Run `pnpm dev` to open a development build.

~~~sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
~~~

## Everyday use

1. **Write a note.** On first launch, you can type straight into the editable welcome note. In rich-text mode, typing `# ` creates a heading, `**bold**` makes text bold, and `- ` starts a list. Create another note with **New Note** in Explorer or **⌘N**.
2. **Import a reference.** Choose **Import Files…** or **Import Folder…** from the Explorer's **Import** menu, or drag files in from Finder. They are copied into Notes. Drop a file on a pane title to open it in that pane. Supported formats include Markdown, plain text, PDF, images, JSON, YAML, CSV, Mermaid, and static HTML.
3. **Switch between writing and preview.** The button beside the eye switches between rich-text and source editing. The eye switches between read-only preview and your last editing mode. Each pane has its own mode, and edits show up in other panes previewing the same file. A note containing only one Mermaid code block displays the diagram across the pane. You can pan or scroll a long diagram, zoom, or export it as SVG or PNG. To insert a Mermaid block while writing, choose **Insert Mermaid Block** or press **⇧⌘M**. The cursor moves inside the block.
4. **Arrange your workspace.** **New Tab** opens a workspace with room for up to five panes. Drag a pane's title to another pane's top, bottom, left, or right edge to split the view there. Drop in the middle to swap panes. Drag a divider to resize them. Click outside a menu or press **Esc** to close it.
5. **Find a file or command.** Use **⌘P** to search by file name or path, or try `ext:md` to filter by extension. **⇧⌘F** searches note contents, and **⇧⌘P** opens the command palette. **Toggle Explorer** shows or hides the sidebar. **⌘B** also works outside the rich-text editor.
6. **Open a terminal.** Use **Open Terminal** in Explorer or press **Control + Backtick**. The shell keeps running when you switch tabs. When the app restarts, a new shell opens in the saved working directory.
7. **Export a copy.** **Export .md** writes the note to a separate file. The first selected destination becomes the default. Use the pane menu to export with a different name, or Explorer to export multiple notes or folders. For other kinds of files, use **Export Copy** in the pane menu.

### Trash and restore

Use the trash icon next to an Explorer entry to move the Notes copy to Trash. **⌘-click** toggles individual selections and **Shift-click** selects a range of visible entries. When a selected folder and its children move to Trash together, its children remain inside it. You can export selected notes in a batch.

In Trash you can restore or permanently delete the selection or all items. The app asks for confirmation before permanent deletion. If a file with the same name already exists at the restore destination, the item stays in Trash and you'll see why it wasn't restored.

### Appearance and external changes

Under **Settings → 外観 (Appearance)**, choose Light, Dark, System, Paper, Pine, or Midnight. Adjust accent, background, and text colors in the preview. The app adjusts colors that would be difficult to read, and you can reset the theme to its defaults.

If the managed copy of an open note changes on disk, egomemo reloads it if you have no unsaved edits. If both versions changed, it keeps the on-disk version and your draft. You can choose which version to show or export a separate file. If there's unsaved recovery data, the app offers it at the next launch.

## First launch

An empty library gets one editable welcome note named `はじめてのegomemo.md`. You can change or delete it. To revisit the in-app guide, open **Settings → 使い方 (How to Use)**.

## Templates, bookmarks, and links

- Choose **New from Template** for a daily report, meeting notes, or research notes. Add or edit your own templates under **Settings → テンプレート (Templates)**. **New Note** and **⌘N** still create a blank note.
- The pin beside the trash icon adds the file to **Bookmarks**. Click it again to unpin it.
- Select the text you want to link to and choose **Copy Note Link**. In another note, select the text to turn into a link and press **⌘V**. Click the link in preview, or **⌘-click** in rich-text mode, to open the target passage in a new preview tab. Links don't automatically follow moved or renamed notes, or passages whose selected text has been edited.

## Static HTML preview

Files ending in `.html` or `.htm` open in a read-only pane. Inline CSS, in-page links such as `#quiz`, native `details` and `summary` sections, and embedded images work. Dynamic features that depend on external JavaScript, such as filtering a report by date or category, do not.

The preview blocks HTML scripts, external links, network requests, and references to other local files. Larger reports are read by a file worker and rendered in a sandbox that doesn't share its origin with the app's main view.

## Files and architecture

- Notes and references are stored under the Electron user-data directory, normally `~/Library/Application Support/egomemo/notes/` on macOS. Edits, moves, and deletions apply to that managed copy. Imports with a duplicate name get a number suffix. Exports either get a suffix or are skipped, depending on your Markdown export settings.
- When updating from an earlier version that opened external folders directly, egomemo restores tab and pane layouts. Panes that held external files reopen empty; if an empty pane was selected in the first window, it opens a new note. The previous session is saved as `session.before-managed-notes.json` in user data. Use **Import** to bring in the old files you need.
- Settings, window and tab layouts, Trash, and recovery files are also stored in the user-data directory. Image attachments are kept in `.assets/images/` under Notes and referenced by relative path. Exports can copy the necessary images as well.
- Electron's main process manages file authorization, revision checks, external changes, and terminal sessions. File operations use directory descriptors and reject symbolic and hard links. A sandboxed, context-isolated preload exposes validated IPC, and React and Zustand manage the split layout for each window.
- The source editor uses CodeMirror, the rich-text editor uses Tiptap, previews use unified, KaTeX, Mermaid, and PDF.js, and the terminal uses xterm.js and node-pty. Unedited Markdown blocks keep their original syntax. Blocks the rich editor cannot represent are preserved and can be edited in source mode.

## Testing and limits

- End-to-end tests operate Electron windows with synthetic data. They cover first input, older session migration, same-name imports, byte-for-byte preservation of originals, pane dragging, saving, and restoration. Tests supply OS dialog choices and send real file drops through Chromium. HTML cases use a synthetic report of about 6 MB and 1,150 stories plus a quiz to check narrow panes, in-page navigation, disclosure sections, and blocked network access.
- Text and HTML previews support files up to 8 MiB; PDF and image previews support files up to 80 MiB. Crash recovery data is stored separately from autosaved notes.
- For Markdown that references images by relative path, import the folder that contains both the note and its images. Imports exclude symbolic and hard links.
- Terminal sessions don't load your shell initialization scripts. Command history stays within each session, and changing directories with `cd` doesn't change the startup directory preference.
- File replacement uses atomic rename. It doesn't preserve extended attributes or access-control lists, and another app writing through an already-open file descriptor may still write to the old file. Actual Japanese IME behavior and Finder drag and drop are checked manually on macOS.

## License and author

egomemo's code is licensed under [GNU GPL v3.0](../LICENSE). If you distribute a modified build, provide its corresponding source as required by the license. Third-party code and assets retain their own licenses; see [third-party notices and source](../THIRD-PARTY.md).

Created by [@seiyaosawa](https://github.com/seiyaosawa). The egomemo name and official icon are separate from the code license; see [BRANDING.md](../BRANDING.md).
