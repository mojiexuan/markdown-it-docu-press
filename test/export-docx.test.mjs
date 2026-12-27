import assert from "node:assert/strict";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { JSDOM } from "jsdom";
import { createExporter } from "markdown-it-docu-press/export";

function children(node, name) {
  return [...node.getElementsByTagName("w:" + name)];
}

async function docx(markdown, options = {}) {
  const bytes = await createExporter({ full: { shiki: false }, ...options }).parse(markdown).toDOCX();
  const parts = unzipSync(bytes);
  const xml = strFromU8(parts["word/document.xml"]);
  const doc = new JSDOM(xml, { contentType: "text/xml" }).window.document;
  return { parts, doc, paras: children(doc, "p") };
}

test("DOCX keeps the engine's headings, links, lists, tasks, callouts, math and embedded images editable", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+YAAAAASUVORK5CYII=";
  const { parts, doc, paras } = await docx([
    "# 说明", "[返回](#说明) 和 [链接](https://example.org/)", "1. 第一行\n2. 第二行",
    "- [x] 完成\n- [ ] 下一步", "::: tip 提示\n**重点内容**\n:::", "$x^2$", "![图片](./image.png)",
  ].join("\n\n"), { resolveImage: () => png });
  assert.equal(children(paras[0], "pStyle")[0].getAttribute("w:val"), "Heading1");
  assert.equal(children(paras[0], "keepNext").length, 1);
  assert.equal(children(paras[0], "keepLines").length, 1);
  assert.equal(children(paras[1], "widowControl").length, 1);
  const bookmark = children(paras[0], "bookmarkStart")[0].getAttribute("w:name");
  assert.equal(children(paras[1], "hyperlink")[0].getAttribute("w:anchor"), bookmark);
  assert.match(strFromU8(parts["word/_rels/document.xml.rels"]), /Target="https:\/\/example\.org\/"/);
  assert.equal(children(doc, "numPr").length, 2);
  assert.equal(doc.getElementsByTagName("w14:checkbox").length, 2);
  const title = paras.find(p => p.textContent.includes("提示"));
  assert.equal(children(title, "keepNext").length, 1);
  assert.equal(children(title, "pBdr").length, 0);
  assert.equal(children(title, "shd").length, 1);
  const checked = paras.find(p => p.textContent.includes("完成"));
  const pending = paras.find(p => p.textContent.includes("下一步"));
  assert.equal(children(checked, "strike").length, 1);
  assert.ok(children(checked, "color").some(node => node.getAttribute("w:val") === "66666F"));
  assert.equal(children(pending, "strike").length, 0);
  assert.equal(doc.getElementsByTagName("m:oMath").length, 1);
  assert.equal(children(doc, "drawing").length, 1);
  assert.ok(Object.keys(parts).some(path => /^word\/media\/.+\.png$/.test(path)));
});

test("DOCX uses the specified paper and margins and collapses leading, repeated and trailing page breaks", async () => {
  const marker = "<!-- pagebreak -->";
  const { doc, paras } = await docx([
    marker, "# 第一章", "文字", marker, marker, "## 第二章", "下一页", marker,
  ].join("\n\n"), { page: { width: 297, height: 210, margin: 15 } });
  const size = children(doc, "pgSz")[0], margin = children(doc, "pgMar")[0];
  assert.equal(size.getAttribute("w:orient"), "landscape");
  assert.equal(size.getAttribute("w:w"), "16838");
  assert.equal(size.getAttribute("w:h"), "11906");
  for (const side of ["left", "right", "top", "bottom"]) assert.equal(margin.getAttribute("w:" + side), "850");
  assert.deepEqual(paras.map(p => p.textContent), ["第一章", "文字", "第二章", "下一页"]);
  assert.equal(children(doc, "pageBreakBefore").length, 1);
  assert.equal(children(paras[2], "pageBreakBefore").length, 1);
  assert.equal(children(doc, "br").length, 0);
});

test("DOCX supports a page-break class and keeps a break before a table with its first row", async () => {
  const { doc, paras } = await docx([
    "# 第一章 {.page-break}", "正文", "## 第二章 {.page-break}", "正文",
    "<!-- pagebreak -->", "|列名|\n|---|\n|内容|",
  ].join("\n\n"));
  assert.equal(children(doc, "pageBreakBefore").length, 2);
  assert.equal(children(paras[0], "pageBreakBefore").length, 0);
  assert.equal(children(paras[2], "pageBreakBefore").length, 1);
  const beforeTable = children(doc, "tbl")[0].previousElementSibling;
  assert.equal(children(beforeTable, "pageBreakBefore").length, 1);
  assert.equal(children(beforeTable, "keepNext").length, 1);
  assert.equal(children(beforeTable, "spacing")[0].getAttribute("w:line"), "1");
});

test("Long DOCX tables repeat the header and keep normal rows intact, allowing an oversized row to span pages", async () => {
  const long = "多页表格".repeat(900);
  const { doc } = await docx([
    "|序号|说明|", "|---:|---|", ...Array.from({ length: 100 }, (_, i) => "| " + i + " | 普通行 |"),
    "| 100 | " + long + " |", "| 101 | 最后一行 |",
  ].join("\n"));
  const rows = children(doc, "tr");
  assert.equal(rows.length, 103);
  assert.equal(children(doc, "tblHeader").length, 1);
  assert.equal(children(rows[0], "tblHeader").length, 1);
  assert.ok(children(rows[0], "keepNext").length > 0);
  assert.equal(children(rows[1], "keepNext").length, 0);
  assert.equal(children(doc, "cantSplit").length, 102);
  assert.equal(children(rows[101], "cantSplit").length, 0);
  assert.ok(rows[101].textContent.endsWith(long));
  assert.ok(rows.at(-1).textContent.endsWith("最后一行"));
  const width = children(doc, "gridCol").reduce((sum, col) => sum + Number(col.getAttribute("w:w")), 0);
  assert.equal(width, Math.round((210 - 2 * 18) * 1440 / 25.4));
});

test("DOCX retains code captions and all panels without exporting icons or language badges", async () => {
  const { doc, paras } = await docx([
    "::: code-group", "~~~bash [npm] icon=npm", "npm install", "~~~", "",
    "~~~ts [TypeScript] icon=ts file=app.ts", "const n = 1;", "~~~", ":::",
  ].join("\n"));
  assert.deepEqual(paras.map(p => p.textContent), ["npm", "npm install", "app.ts", "const n = 1;"]);
  assert.equal(children(doc, "drawing").length, 0);
  assert.equal(children(paras[0], "keepNext").length, 1);
});

test("DOCX lets long code paginate without splitting into hard-coded pages or dropping lines", async () => {
  const lines = Array.from({ length: 150 }, (_, i) => i === 20 ? "" : "  const n" + i + " = " + i + ";");
  const { doc, paras } = await docx(["~~~ts", ...lines, "~~~"].join("\n"));
  assert.deepEqual(paras.map(p => p.textContent), lines);
  assert.equal(children(paras[0], "keepNext").length, 1);
  assert.equal(children(paras[75], "keepNext").length, 0);
  assert.equal(children(paras.at(-2), "keepNext").length, 1);
  assert.equal(children(paras.at(-1), "keepNext").length, 0);
  assert.equal(children(doc, "keepLines").length, 0);
  assert.equal(children(doc, "pageBreakBefore").length, 0);
});

test("DOCX reserves a one-twip end mark after a final table instead of an automatic blank last page", async () => {
  const rows = Array.from({ length: 21 }, (_, i) => "| " + (i + 1) + " | test |");
  const { doc } = await docx(["| A | TABLEHEAD |", "|---|---|", ...rows].join("\n"));
  const last = children(doc, "tbl")[0].nextElementSibling;
  assert.equal(last.tagName, "w:p");
  assert.equal(last.textContent, "");
  assert.equal(children(last, "spacing")[0].getAttribute("w:line"), "1");
  assert.equal(children(last, "spacing")[0].getAttribute("w:lineRule"), "exact");
  assert.equal(children(last, "vanish").length, 1);
});

test("DOCX keeps a figure with its caption and compact task lists together", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+YAAAAASUVORK5CYII=";
  const { paras } = await docx("![Plan](plan.png)\n\n- [x] First\n- [ ] Last", { resolveImage: () => png });
  assert.equal(children(paras[0], "keepNext").length, 1);
  assert.equal(children(paras[1], "keepNext").length, 0);
  assert.equal(children(paras[2], "keepNext").length, 1);
  assert.equal(children(paras[3], "keepNext").length, 0);
});
