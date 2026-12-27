import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createExporter } from "markdown-it-docu-press/export";
import { parseYaml } from "markdown-it-docu-press/frontmatter";

async function main() {
  const file = extension => new URL(`./guide.${extension}`, import.meta.url);
  const formats = ["html", "docx", "pdf", "png"];
  const existing = formats.find(format => existsSync(file(format)));
  if (existing) throw new Error(`Move guide.${existing} before exporting. No files were written.`);

  const { data, content } = parseYaml(await readFile(file("md"), "utf8"));
  const doc = createExporter({ lang: data.lang, fontSize: 14, lineHeight: 1.6 }).parse(content);

  // Finish rendering before writing files. PDF and PNG use a local Chromium browser.
  const outputs = {
    html: await doc.toHTML(),
    docx: await doc.toDOCX(),
    pdf: await doc.toPDF(),
    png: await doc.toPNG(),
  };
  for (const format of formats) {
    await writeFile(file(format), outputs[format], { flag: "wx" });
    console.log(`guide.${format}`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main();
}
