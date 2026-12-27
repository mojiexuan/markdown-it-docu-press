---
lang: en
---
# DocuPress export guide

`markdown-it-docu-press` 2.2.0 renders your Markdown once. Use the same document to produce a web page, an editable draft, a printout and an image.

## Start with a web page

Install the engine, save this code as `preview.mjs` and run `node preview.mjs`.

```js [preview.mjs]
import { writeFile } from "node:fs/promises";
import { createExporter } from "markdown-it-docu-press/export";

const doc = createExporter().parse("# DocuPress");
await writeFile("preview.html", await doc.toHTML(), { flag: "wx" });
```

## Reuse the same document

| Goal | Method | Output file |
| --- | --- | --- |
| Read offline | `doc.toHTML()` | guide.html |
| Edit with a colleague | `doc.toDOCX()` | guide.docx |
| Print an A4 handout | `doc.toPDF()` | guide.pdf |
| Share a full-page image | `doc.toPNG()` | guide.png |

::: tip How wide is the image?
The default viewport is 896 pixels wide. At twice the resolution, the PNG is $896 \times 2 = 1792$ pixels wide.
:::

## Export this guide

- [x] Save `guide.md` and `export.mjs` in the same folder.
- [ ] Check that Chrome or Edge is installed, then run `node export.mjs`.
