<p align="center">
  <img src="build/egomemo.icon/Assets/egomemo-icon-original.png" alt="egomemo app icon" width="96" />
</p>

<h1 align="center">egomemo</h1>

<p align="center"><strong>仕様を書くたびに、アプリやタブを行き来しなくていい。</strong></p>

<p align="center">
  <a href="https://github.com/seiyaosawa/egomemo-oss/releases/latest"><strong>Mac版をダウンロード</strong></a>
  · <a href="#from-source">ソースからビルド</a>
  · <a href="docs/guide.ja.md">詳しい使い方</a>
  · <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/egomemo-demo.gif" alt="15秒の実演。Markdownで仕様を書き、HTML、ターミナル、Mermaid図を開く。最後はPDFと画像も並べた5ペインで仕様メモを追記する" />
</p>

仕様を書きながら、PDFで前提を確認し、画像で画面を見て、Mermaidでフローを追う。egomemoは、そんなときに資料とメモをひとつの画面に並べて使えるMac用のメモアプリです。

## できること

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

DMGは `release/` に作られます。自分のMacでのビルドにApple Developer Programの有料登録は不要です。開発・テストコマンドと細かい仕様は[開発ガイド](docs/guide.ja.md)にあります。

## コントリビュート

不具合や改善案の報告、PRの出し方は [CONTRIBUTING.md（英語）](CONTRIBUTING.md) を参照してください。報告やPRは日本語でも受け付けています。

## ライセンス

作者：[@seiyaosawa](https://github.com/seiyaosawa)

コードは [GPLv3](LICENSE)。公式の名前とアイコンの扱いは [BRANDING.md](BRANDING.md)、同梱ライブラリの表記は [THIRD-PARTY.md](THIRD-PARTY.md) を参照してください。
