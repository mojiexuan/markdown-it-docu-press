import assert from "node:assert/strict";
import { test } from "node:test";
import { Document, Packer, Paragraph } from "docx";
import { unzipSync, strFromU8 } from "fflate";
import { parseFragment } from "parse5";
import sharp from "sharp";
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { wordBitmap, wordChart, wordMath } from "../dist/export-word-media.js";

async function unpack(children) {
  const doc = new Document({ sections: [{ children: [new Paragraph({ children })] }] });
  const files = unzipSync(await Packer.toBuffer(doc));
  const xml = strFromU8(files["word/document.xml"]);
  return { files, xml };
}

function media(files, extension) {
  return Object.entries(files).filter(([path]) =>
    path.startsWith("word/media/") && path.endsWith("." + extension)).map(([, bytes]) => bytes);
}

test("KaTeX annotations become editable Word equations once, preserving unknown TeX", async () => {
  const md = await createFullMarkdown();
  const formula = String.raw`\frac{\sqrt{x^2+1}}{2}+\sum_{i=0}^n i`;
  const katex = parseFragment(md.renderInline("$" + formula + "$")).childNodes[0];
  const { xml } = await unpack([wordMath(katex), wordMath("\\unsupportedcommand{中文}")]);
  assert.equal(xml.match(/<m:oMath>/g).length, 2);
  for (const tag of ["f", "rad", "sSup", "nary"]) assert.ok(xml.includes("<m:" + tag + ">"));
  assert.doesNotMatch(xml, /\\frac|katex|annotation/);
  assert.match(xml, /\\unsupportedcommand\{中文\}/);
});

test("DOCX bounds an SVG to both page dimensions, embeds a PNG fallback and strips external references", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1600" onload="bad()">' +
    '<script>bad()</script><foreignObject><p>bad()</p></foreignObject>' +
    '<image href="file:///ignore.png"/><image href="data:image/png;base64,PHN2Zy8+"/>' +
    '<defs><rect id="box" width="100%" height="100%" fill="#247ad8"/></defs><use href="#box"/>' +
    '<path style="fill:url(https://invalid.example/path)"/><text x="20" y="20">标题</text></svg>';
  const chart = await wordChart("data:image/svg+xml," + encodeURIComponent(svg), 400, 500, "图表说明");
  const { xml, files } = await unpack([chart]);
  assert.match(xml, /<wp:extent cx="2381250" cy="4762500"/); // 250 × 500 px
  assert.match(xml, /descr="图表说明"/);
  assert.match(xml, /<asvg:svgBlip/);
  const [vector] = media(files, "svg");
  assert.match(strFromU8(vector), /标题/);
  assert.match(strFromU8(vector), /href="#box"/);
  assert.doesNotMatch(strFromU8(vector), /bad\(\)|foreignObject|script|file:|invalid\.example|data:image/);
  const [png] = media(files, "png");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const pixel = await sharp(png).extract({ left: 250, top: 500, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...pixel], [36, 122, 216]); // The fallback must contain the #247ad8 rectangle.
});

test("DOCX keeps native bitmaps, converts WebP and never fetches URLs", async () => {
  const bitmap = sharp({ create: { width: 42, height: 30, channels: 3, background: "#aaa" } });
  const jpg = await bitmap.jpeg().toBuffer();
  const webp = await bitmap.webp().toBuffer();
  const { files, xml } = await unpack([
    await wordBitmap("data:image/jpeg;base64," + jpg.toString("base64"), 100, 100),
    await wordBitmap("data:image/webp;base64," + webp.toString("base64"), 100, 100),
  ]);
  assert.equal(xml.match(/<wp:extent cx="400050" cy="285750"/g).length, 2);
  assert.deepEqual(Buffer.from(media(files, "jpg")[0]), jpg);
  assert.equal(media(files, "png").length, 1);
  await assert.rejects(wordBitmap("https://invalid.example/test.jpg", 100, 100), /embedded image/);
});
