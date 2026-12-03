export const welcomeFile = 'はじめてのegomemo.md'

export const welcomeNote = `# はじめての egomemo

ここは、文字を書いたら自動でしまってくれるメモ帳です。
このメモも書きかえられます。下に今日のことを1行、書いてみよう。

## まずは、これだけ

1. **書く。** 新しいメモは左の **New Note**（または ⌘N）で作れます。
2. **見た目をたしかめる。** 上の目のマークを押すと、読む画面に変わります。もう一度押すと書けます。
3. **となりに並べる。** 上の **Split Right** で画面を2つに分けられます。右に見たいファイルをドロップしてみよう。

迷ったら、右上の歯車 → **使い方**。

To use egomemo in English: click **Settings** (⚙) → **言語** → **English** → **保存**.
このお手本がいらなくなったら、消しても大丈夫です。

---

今日のメモ：
`

export const guide = [
  ['メモを書く', '左の New Note を押すと、まっさらなメモが開きます。⌘N でも作れます。そこに好きなことを書いてみましょう。ふだんは、書く手を止めると自動で保存されます。⌘S でも保存できます。'],
  ['見出しや図を作る', '目のマークで「書く画面」と「読む画面」を切り替えます。書く画面では文字を太くしたり、箇条書きにしたりできます。記号で書くなら、行の先頭に「# 」を付けると見出しになります。枝分かれのマークを押すと、Mermaid という図のための枠を入れられます。'],
  ['資料をとなりに置く', 'Split Right（右に分ける）や Split Down（下に分ける）を押します。分けた画面にPDF・画像・HTMLなどをドラッグすると、メモと並べて読めます。取り込むのはコピーなので、もとのファイルは変わりません。'],
  ['メモを整理する', '左の Explorer はメモの置き場所です。フォルダに分けたり、大事なメモをピンで留めたりできます。New from Template なら、日報などのひな形から始められます。まちがって消したメモは、ゴミ箱に残っていれば戻せます。'],
  ['別のメモの一節につなぐ', '飛び先の文をなぞって選び、上の鎖のマーク（Copy Note Link）を押します。別のメモでリンクを付けたい文を選んで ⌘V。読む画面でその文を押すと、飛び先の一節が光ります。'],
  ['メモを持ち出す', 'Export .md を押すと、メモを別の場所にファイルとして保存できます。同じメモをほかのアプリで読みたいときに使えます。'],
  ['ボタンや近道を探す', '右上の ⌘ マークを押すと、できることとキーボードの近道を探せます。名前でメモを探すなら ⌘P。色や文字の大きさは設定から変えられます。'],
] as const

const englishWelcome = `# Welcome to egomemo

This is a notebook that saves as you write.
This note is yours to edit. Try adding one line about your day below.

## Three things to try

1. **Write.** Choose **New Note** in the sidebar, or press ⌘N.
2. **Read.** Click the eye icon to preview what you wrote. Click again to edit.
3. **Work side by side.** Click **Split Right**, then drop a file into the new pane to read it next to your note.

For help, click the gear in the top right → **How to Use**.
You can delete this sample whenever you like.

---

Today's note:
`

export const welcomes = {
  ja: [welcomeFile, welcomeNote],
  en: ['Welcome to egomemo.md', englishWelcome],
} as const

export const guides = {
  ja: guide,
  en: [
    ['Write a note', 'Choose New Note on the left, or press ⌘N. Start typing in the blank note. egomemo normally saves after you pause. You can also press ⌘S to save right away.'],
    ['Add headings and diagrams', 'Use the eye icon to switch between editing and reading. In the editor, you can make text bold or add lists. In Markdown, type # followed by a space at the start of a line to make a heading. Use the branching icon to insert a Mermaid diagram block.'],
    ['Open a reference beside your note', 'Click Split Right or Split Down, then drop a PDF, image, or HTML file into the new pane. egomemo imports a copy and does not change your original file.'],
    ['Organize your notes', 'Keep notes in folders in Explorer, or pin the ones you use most. New from Template lets you start with a ready-made layout. If you delete a note by mistake, you can restore it while it is still in Trash.'],
    ['Link to a passage in another note', 'Select the text you want to jump to, then click Copy Note Link. In another note, select the text you want to turn into a link and press ⌘V. In preview mode, click the link to jump to the highlighted passage.'],
    ['Export your notes', 'Click Export .md to save a Markdown copy somewhere you choose and read it in other apps.'],
    ['Find commands and keyboard shortcuts', 'Click the ⌘ icon at the top right to look up commands and their keyboard shortcuts. Press ⌘P to find a note by name. Change colors and text size in Settings.'],
  ],
} as const
