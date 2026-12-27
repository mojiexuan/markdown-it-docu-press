import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { JSDOM } from "jsdom";
import { createMarkdown } from "markdown-it-docu-press";
import { createExporter } from "markdown-it-docu-press/export";

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+YAAAAASUVORK5CYII=", "base64");
const read = html => new JSDOM(html).window.document;

test("export language controls built-in labels unless the renderer explicitly overrides it", async () => {
  const sample = "::: tip\nExample\n:::";
  const doc = read(await createExporter({ lang: "en-US" }).parse(sample).toHTML());
  assert.equal(doc.documentElement.lang, "en-US");
  assert.equal(doc.querySelector(".custom-container-title").textContent, "Tip");
  const zh = createExporter({ lang: "en", full: { language: "zh" } });
  assert.equal(read(await zh.parse(sample).toHTML()).querySelector(".custom-container-title").textContent, "提示");
});

test("all four outputs share one lazy Markdown render and image pass, including concurrent requests", async () => {
  let parses = 0, images = 0;
  const captures = [];
  const engine = createMarkdown({
    setup(md) { md.core.ruler.push("count", () => { parses++; }); },
    classes: { h2: "from-editor" },
  });
  const exporter = createExporter({
    engine, page: { width: 240, height: 170, margin: 12 }, width: 760, scale: 1.5,
    async resolveImage(src) {
      assert.equal(src, "assets/pixel.png");
      images++;
      return { data: pixel, mime: "image/png" };
    },
    adapter: {
      async renderPDF(markup, options) {
        captures.push(markup);
        assert.equal(options.page.margin, 12);
        options.page.margin = 100;
        return Uint8Array.of(1);
      },
      async renderPNG(markup, options) {
        captures.push(markup);
        assert.equal(options.page.margin, 12);
        assert.equal(options.width * options.scale, 1140);
        return Uint8Array.of(2);
      },
    },
  });
  const doc = exporter.parse("# **Book** title\n\n## Chapter\n\n![one](assets/pixel.png) ![two][ref]\n\n[ref]: assets/pixel.png");
  assert.equal(parses, 0);
  const [html, word, pdf, png] = await Promise.all([doc.toHTML(), doc.toDOCX(), doc.toPDF(), doc.toPNG()]);
  assert.equal(parses, 1);
  assert.equal(images, 1);
  assert.ok(captures.length === 2 && captures.every(value => value === html));
  assert.deepEqual([...pdf, ...png], [1, 2]);
  const parsed = read(html);
  assert.equal(parsed.title, "Book title");
  assert.equal(parsed.querySelector("h2.from-editor").textContent, "Chapter");
  assert.equal(parsed.querySelectorAll('img[src^="data:image/png;base64,"]').length, 2);
  assert.match(html, /size: 240mm 170mm; margin: 12mm/);
  assert.doesNotMatch(html, /data:font\/woff2|assets\/pixel/);
  const xml = strFromU8(unzipSync(word)["word/document.xml"]);
  assert.match(xml, /Chapter/);
  assert.equal(xml.match(/<w:drawing>/g).length, 2);
  assert.equal(read(await exporter.parse("# Next").toHTML()).title, "Next");
  assert.equal(parses, 2);
});

test("full export embeds the engine theme, code highlighting and offline math assets only when needed", async () => {
  const exporter = createExporter({ theme: "dark", fontSize: 18, lineHeight: 1.6 });
  const html = await exporter.parse([
    "---", "title: 公式笔记", "---", "# 正文", "", "::: details 例题", "$x^2$", ":::",
    "", "~~~ts", "const answer = 42", "~~~",
  ].join("\n")).toHTML();
  const doc = read(html);
  assert.equal(doc.title, "公式笔记");
  assert.equal(doc.querySelector("main").dataset.theme, "dark");
  assert.ok(doc.querySelector("details[open] .katex"));
  assert.ok(doc.querySelector("pre.shiki code .line"));
  assert.match(html, /data:font\/woff2;base64,/);
  assert.doesNotMatch(html, /url\(fonts\/|@import\s/);
  assert.match(html, /--dp-font-size: 18px/);
  assert.match(html, /--dp-line-height: 1.6/);
  const plain = await exporter.parse("# Test").toHTML();
  assert.doesNotMatch(plain, /data:font\/woff2/);
});

test("standalone HTML strips active content and escapes document metadata", async () => {
  const title = '</title><script>alert(1)</script>';
  const html = await createExporter({
    title, lang: 'en" onload="alert(1)', full: { markdown: { html: true } },
  }).parse([
    "# Main", '<script>bad()</script>', '<iframe src="https://example.org"></iframe>',
    '<p onclick="bad()"><a href="javascript:void(0)">click</a> <a href="#main">safe</a></p>',
  ].join("\n\n")).toHTML();
  const doc = read(html);
  assert.equal(doc.title, title);
  assert.equal(doc.querySelector("script, iframe, [onload], [onclick], [href^='javascript:']"), null);
  assert.ok(doc.querySelector('a[href="#main"]'));
  assert.match(doc.querySelector('meta[http-equiv]').content, /default-src 'none'/);
});

test("images have no implicit file or network access and missing content is explicit", async () => {
  const url = "https://example.org/missing.png";
  const source = "![Diagram](" + url + ")";
  await assert.rejects(createExporter().parse(source).toHTML(), /Cannot embed image: https:.*resolveImage/);
  await assert.rejects(createExporter({ resolveImage: () => "data:text/html;base64,YQ==" }).parse(source).toDOCX(), /image data URI/);
  const fallback = await createExporter({ missingImage: "alt" }).parse(source).toHTML();
  assert.equal(read(fallback).body.textContent.trim(), "Diagram");
  assert.doesNotMatch(fallback, /<img |example\.org/);
});

test("CommonJS supports standalone breaks without altering code samples or creating empty pages", async () => {
  const cjs = createRequire(import.meta.url)("markdown-it-docu-press/export");
  const br = "<!-- pagebreak -->";
  const source = [br, "# A", "text", br, br, "## B", "~~~text\n" + br + "\n~~~", "end", br].join("\n\n");
  const doc = read(await cjs.createExporter({ full: { shiki: false } }).parse(source).toHTML());
  assert.equal(doc.querySelectorAll(".page-break").length, 1);
  assert.equal(doc.querySelector("h2.page-break").textContent, "B");
  assert.equal(doc.querySelector("pre").textContent.trim(), br);
});

test("invalid layouts and conflicting engine options fail before rendering", () => {
  assert.throws(() => createExporter({ page: { margin: 100 } }), /margins/);
  assert.throws(() => createExporter({ width: 600.5 }), /integer/);
  assert.throws(() => createExporter({ scale: 1.3 }), /0.25/);
  assert.throws(() => createExporter({ lineHeight: NaN }), /lineHeight/);
  assert.throws(() => createExporter({ fontFamily: "serif; display:none" }), /fontFamily/);
  assert.throws(() => createExporter({ full: {}, engine: createMarkdown() }), /full or engine/);
});

test("escaped break markers are literal, consecutive real markers start just one new page", async () => {
  const marker = "<!-- pagebreak -->";
  const source = ["A", "\\" + marker, "B", marker + "\n" + marker, "C"].join("\n\n");
  for (const options of [{}, { engine: createMarkdown() }, { full: { markdown: { html: true } } }]) {
    const doc = read(await createExporter(options).parse(source).toHTML());
    assert.deepEqual([...doc.querySelectorAll("main > p")].map(p => p.textContent), ["A", marker, "B", "C"]);
    assert.equal(doc.querySelectorAll(".page-break").length, 1);
    assert.equal(doc.querySelector(".page-break").textContent, "C");
  }
});

test("DOCX can recover from unreadable bitmap data with a single text alternative", async () => {
  const bytes = await createExporter({
    resolveImage: () => ({ mime: "image/png", data: Uint8Array.of(0) }), missingImage: "alt",
  }).parse("![Diagram](bad.png)").toDOCX();
  const xml = strFromU8(unzipSync(bytes)["word/document.xml"]);
  assert.equal(xml.match(/Diagram/g)?.length, 1);
});
