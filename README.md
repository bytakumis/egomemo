<p align="center">
  <img src="build/egomemo.icon/Assets/egomemo-icon-original.png" alt="egomemo app icon" width="96" />
</p>

<h1 align="center">egomemo</h1>

<p align="center"><strong>開いたらすぐ書けて、書きながら資料も見られる。</strong></p>
<p align="center">A local-first Mac app for taking notes with your references beside you.</p>

<p align="center">
  <a href="https://github.com/seiyaosawa/egomemo-oss/releases/latest"><strong>⬇ Download for Mac</strong></a>
  · <a href="#from-source">ソースからビルド</a>
  · <a href="docs/guide.md">詳しい使い方</a>
</p>

<p align="center"><a href="#日本語">日本語</a> · <a href="#english">English ↓</a></p>

<p align="center">
  <img src="docs/assets/egomemo-demo.gif" alt="Writing a note, splitting the workspace, and opening a reference beside it in egomemo" />
</p>

<p align="center">メモの隣に資料を開く · Write with a reference beside you</p>

## 日本語

普段は、すぐに書けるメモ帳。調べものをするときだけ画面を分けて、メモの隣に PDF や図、HTML の資料を並べられます。

### できること

- **すぐ書く。** Markdown は書きながら見た目に反映。元の記法を書きたいときは、ペインごとにソース表示に切り替え。
- **隣に置く。** PDF、画像、Mermaid、静的 HTML、ターミナルを、ひとつのタブに最大5ペインまで。配置はドラッグで変えられます。
- **あとで見つける。** フォルダ・ピン留め・全文検索で整理。テンプレートから書き始めたり、別のメモの一節にリンクしたりできます。

メモはMacの中に保存します。取り込んだ資料は**アプリ内のコピー**として扱い、編集しても元ファイルは変わりません。メモは `.md` で書き出せます。

## インストール

**Apple Silicon 搭載のMac向け（M1以降）。** アプリを使うだけなら、Node.jsやXcodeは不要です。

1. [Releases](https://github.com/seiyaosawa/egomemo-oss/releases/latest) で **`egomemo-*-arm64.dmg`** をダウンロード。
2. DMGを開いて、**egomemo** を **Applications** にドラッグ。
3. Applicationsから開く。**⌘N** で新しいメモ、**⌘P** でファイル検索。

> 配布DMGはAppleの公証を受けていません。macOSに初回起動を止められた場合は、公式Releasesから取得したファイルかを確認し、[Apple公式手順](https://support.apple.com/ja-jp/102445)に沿って、警告を閉じてから **システム設定 → プライバシーとセキュリティ → このまま開く** を選び、確認画面で開いてください。自分のMacで下の手順からビルドすることもできます。

<a id="from-source"></a>

## ソースからビルド

Apple SiliconのMac、Node.js 24.22以上の24系、pnpm 11.25.0、Icon Composer形式に対応したXcodeが必要です。

クローンするか、**Code → Download ZIP** で展開し、`package.json` があるフォルダで実行してください。

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dist:mac
```

DMGは `release/` に作られます。自分のMacでのビルドにApple Developer Programの有料登録は不要です。開発・テストコマンドと細かい仕様は[開発ガイド](docs/guide.md)にあります。

## ライセンス

作者：[@seiyaosawa](https://github.com/seiyaosawa)

コードは [GPLv3](LICENSE)。公式の名前とアイコンの扱いは [BRANDING.md](BRANDING.md)、同梱ライブラリの表記は [THIRD-PARTY.md](THIRD-PARTY.md) を参照してください。

---

## English

**Start writing right away, with your references beside you.**

egomemo is a local-first note app for Mac. Use it as a simple notebook, or split the workspace to keep a PDF, diagram, or HTML reference next to what you’re writing.

### What you can do

- **Write right away.** Markdown formatting appears as you type. Switch any pane to source view when you want to edit the markup directly.
- **Put references beside your notes.** Open PDFs, images, Mermaid diagrams, static HTML, and a terminal in up to five panes per tab. Drag panes to rearrange them.
- **Find things later.** Organize notes with folders, bookmarks, and full-text search. Start with a template or link to a specific passage in another note.

Your notes are stored on your Mac. Imported files are copied into the app, so editing them leaves the originals untouched. You can export notes as `.md` files.

### Install

**For Apple Silicon Macs (M1 or newer).** You don’t need Node.js or Xcode to use the prebuilt app.

1. Download **`egomemo-*-arm64.dmg`** from [GitHub Releases](https://github.com/seiyaosawa/egomemo-oss/releases/latest).
2. Open the DMG and drag **egomemo** into **Applications**.
3. Open egomemo from Applications. Press **⌘N** for a new note or **⌘P** to find a file.

> The distributed DMG is not notarized by Apple. If macOS blocks it on first launch, make sure it came from the official GitHub Releases page and follow [Apple’s instructions](https://support.apple.com/en-us/102445): dismiss the alert, then go to **System Settings → Privacy & Security → Open Anyway** and confirm. You can also build it yourself using the steps below.

### Build from source

Requirements: an Apple Silicon Mac, Node.js 24.22 or newer in the 24.x series, pnpm 11.25.0, and an Xcode version that supports Icon Composer assets.

Clone this repository, or choose **Code → Download ZIP** and extract it. In the folder containing `package.json`, run:

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dist:mac
```

The DMG is created in `release/`. You don’t need a paid Apple Developer Program membership to build it on your own Mac. See the [English user and development guide](docs/guide.en.md) for more details and test commands. For distribution notes, see the [English release notes](docs/releases/v1.0.0.en.md).

### License

Created by [@seiyaosawa](https://github.com/seiyaosawa).

The source code is licensed under [GPLv3](LICENSE). See [BRANDING.md](BRANDING.md) for the official name and icon, and [THIRD-PARTY.md](THIRD-PARTY.md) for bundled dependency notices.

[↑ Back to Japanese](#日本語)
