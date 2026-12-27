import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  closingFence, extractExcerpt, formatLines, formatSurround, imageSources, mayOpenFence, renderDocument, renderWriting, tableLayout,
} from "markdown-it-docu-press/editor";

test("one parse supplies original UTF-16 offsets, component HTML, a shared outline and transferable data", () => {
  const source = [
    "---", "title: 笔记", "---", "# 📚 **内容**", "",
    "> - ***重点*** 和 ~~原文~~，`**代码**`", ">   **第二行**", "",
    "::: tip 示例", "## **内容**", "![图][pic]", ":::", "", "[pic]: assets/example.png",
  ].join("\r\n");
  let parses = 0;
  const layout = renderWriting(source, {
    setup(md) { md.core.ruler.push("count", () => { parses++; }); },
  });
  assert.equal(parses, 1);
  assert.deepEqual(layout, structuredClone(layout));
  assert.deepEqual(layout.headings, renderDocument(source).headings);
  assert.deepEqual(layout.headings.map(h => h.line), [4, 10]);
  assert.deepEqual(layout.marks.map(m => [m.kind, source.slice(m.from, m.to)]), [
    ["metadata", "---\r\ntitle: 笔记\r\n---"], ["heading", "# 📚 **内容**"], ["bold", "**内容**"],
    ["quote", "> "], ["bullet", "-"], ["italic", "***重点***"], ["bold", "**重点**"],
    ["strike", "~~原文~~"], ["code", "`**代码**`"], ["quote", "> "], ["bold", "**第二行**"],
  ]);
  const [block] = layout.blocks;
  assert.equal(layout.blocks.length, 1);
  assert.equal(block.kind, "container");
  assert.match(block.html, /data-local-image="assets\/example.png"/);
  assert.match(block.html, /<strong>内容<\/strong>/);
});

test("links use resolved targets, including references, anchor rewriting and bare links", () => {
  const source = "\uFEFF# 介绍\n\n[**这里**][a] <https://example.org> hi@example.com\n\n[a]: #介绍";
  const { marks, headings } = renderWriting(source, { markdown: { linkify: true } });
  assert.equal(headings[0].text, "介绍");
  const links = marks.filter(m => m.kind === "link");
  assert.deepEqual(links.map(m => [source.slice(m.openEnd, m.closeStart), m.href]), [
    ["**这里**", "#dp-heading-介绍"], ["https://example.org", "https://example.org"],
    ["hi@example.com", "mailto:hi@example.com"],
  ]);
  assert.equal(links[2].from, links[2].openEnd);
  assert.equal(links[2].to, links[2].closeStart);
});

test("plain excerpt and asset discovery respect actual Markdown tokens", () => {
  const source = [
    "# 测试", "", "::: tip", "请看 [链接](url) ![图][image]", ":::", "",
    "`![示例](code.png)`", "", "~~~", "![忽略](other.png)", "~~~", "",
    "[image]: ./assets/photo.png", "[unused]: /ignore.png",
  ].join("\n");
  assert.deepEqual(imageSources(source), ["./assets/photo.png"]);
  assert.ok(extractExcerpt(source, "测试").startsWith("请看 链接 ![示例](code.png)"));
  assert.doesNotMatch(extractExcerpt(source, "测试"), /photo.png|测试/);
});

test("table marks account for escaped pipes, column alignment and unchanged text", () => {
  const source = "名字 | 分数\n:--- | ---:\n甲\\|乙 **重点** | 10";
  const { tables, marks, blocks } = renderWriting(source);
  assert.deepEqual(tables[0].align, ["left", "right"]);
  assert.equal(blocks[0].kind, "table");
  const bold = marks.find(m => m.kind === "bold");
  assert.equal(source.slice(bold.from, bold.to), "**重点**");
});

test("line endings occupy no part of a table row, divider or component edit target", () => {
  const table = tableLayout("a |b\r\n-|--\r\nc|d", 0, 15);
  assert.deepEqual(table.rows.map(row => row.line), [{ from: 0, to: 4 }, { from: 12, to: 15 }]);
  assert.deepEqual(table.divider, { from: 6, to: 10 });
  assert.equal(renderWriting("::: tip\r\nx\r\n:::").blocks[0].editAt, 10);
  assert.equal(renderWriting("::: tip\r\n:::").blocks[0].editAt, 7);

  for (const eol of ["\n", "\r", "\r\n"]) {
    const rows = ["a | b", ":- | -:", "x | **y**"];
    const source = "\uFEFF" + rows.join(eol) + eol;
    const { tables, marks } = renderWriting(source);
    const cut = ({ from, to }) => source.slice(from, to);
    assert.deepEqual(tables[0], tableLayout(source, 0, source.length));
    assert.equal(cut(tables[0].divider), rows[1]);
    assert.deepEqual(tables[0].rows.map(row => cut(row.line)), [rows[0], rows[2]]);
    assert.equal(cut(marks.find(mark => mark.kind === "bold")), "**y**");
  }
});

test("raw CR and mixed line endings keep original heading, text and component offsets", () => {
  const source = "\uFEFF---\rtitle: Note\r---\r# A\r# B\r# C\r\n\r**跨\r行**\n\n::: tip\r💡\r\n:::";
  const { headings, marks, blocks } = renderWriting(source);
  assert.deepEqual(headings.map(h => h.line), [4, 5, 6]);
  assert.deepEqual(renderDocument(source).headings, headings);
  assert.deepEqual(marks.map(m => source.slice(m.from, m.to)), [
    "\uFEFF---\rtitle: Note\r---", "# A", "# B", "# C", "**跨\r行**",
  ]);
  assert.equal(blocks[0].editAt, source.indexOf("💡") + 2);
  assert.equal(source.slice(blocks[0].from, blocks[0].to), "::: tip\r💡\r\n:::");
});

test("fence completion respects the BOM, front matter and every newline style", () => {
  assert.equal(mayOpenFence("\uFEFF$$\r\n"), true);
  assert.deepEqual(closingFence("\uFEFF~~~js", 6), { indent: "", marks: "~~~" });
  for (const eol of ["\n", "\r", "\r\n"]) {
    const source = ["\uFEFF---", "title: Note", "---", "# Title", "", "  ~~~js", "text"].join(eol);
    const at = source.indexOf("js") + 2;
    assert.deepEqual(closingFence(source, at), { indent: "  ", marks: "~~~" });
    assert.equal(closingFence(source + eol + "  ~~~", at), undefined);
    assert.equal(closingFence("~~~js" + eol + "x", 4), undefined);
  }
});

test("line formatting preserves a leading BOM and mixed line separators", () => {
  const source = "\uFEFFa\rb\r\nc\nd";
  const ordered = formatLines(source, "ordered");
  assert.equal(ordered, "\uFEFF1. a\r2. b\r\n3. c\n4. d");
  assert.equal(formatLines(ordered, "ordered"), source);
  for (const eol of ["\r", "\r\n", "\n"]) {
    const text = "a" + eol + "b";
    const { left, right } = formatSurround(text, 0, text.length, "`", true);
    assert.deepEqual([left, right], ["```" + eol, eol + "```"]);
    const wrapped = left + text + right;
    assert.equal(formatSurround(wrapped, 0, wrapped.length, "`", true).text, text);
  }
});

test("CommonJS and ESM expose the same editor entry point", () => {
  const engine = createRequire(import.meta.url)("markdown-it-docu-press/editor");
  const source = "# 标题\n\n![图](a.png)";
  assert.deepEqual(engine.renderWriting(source), renderWriting(source));
  assert.equal(engine.extractExcerpt(source, "标题"), "");
});
