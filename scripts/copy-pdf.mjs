import { cp, mkdir } from 'node:fs/promises'

await mkdir('dist/renderer/pdf', { recursive: true })
for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  await cp('node_modules/pdfjs-dist/' + directory, 'dist/renderer/pdf/' + directory, { recursive: true })
}
