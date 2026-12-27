import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

function check(md, first, chunks) {
  let source = first, previous = "";
  const updates = [];
  const stream = md.createStream({ debounceMs: 0, onUpdate(event) {
    const { start, deleteCount, html } = event.patch;
    previous = previous.slice(0, start) + html + previous.slice(start + deleteCount);
    assert.equal(previous, md.render(source));
    assert.equal(event.html, previous);
    updates.push(event);
  } });
  stream.push(first);
  for (const chunk of chunks) {
    source += chunk;
    stream.push(chunk);
  }
  assert.equal(stream.end(), md.render(source));
  return updates.slice(1, -1);
}

const long = "普通正文，含 English 和 123。".repeat(64);

test("long paragraphs process only new prose and restore trailing spaces once", () => {
  const md = createMarkdown({ classes: { p: "body", strong: "highlight" } });
  const start = "**重点**、`code`、[链接](/docs) " + long + " \t";
  const chunks = [" ", "\t", "A < B", " & C", "，\ud83d", "\ude80", "\u3000", "\0", ' "尾部"  ', "结束"];
  const events = check(md, start, chunks);
  assert.equal(events.reduce((sum, e) => sum + e.parsedLength, 0), chunks.join("").length);
  assert.ok(events.every(e => e.blockPatch?.kind === "paragraph"));
  assert.equal(events.map(e => e.blockPatch.text).join(""), ' \t \tA < B & C，🚀\u3000\uFFFD "尾部"  结束');
});

test("new delimiters, trailing escapes, surrogate pairs and later references can reinterpret prose", () => {
  const md = createMarkdown();
  for (const [prefix, ...parts] of [
    [long, " &am", "p", ";", " <https://example.org", ">"],
    [long, " [link]", "(/gu", "ide)", " and ", "**em", "phasis**"],
    [long + "\\", "!", "   ", "more"],
    [long + "_text_", "next", " word"],
    [long + "*!*\ud835", "\udc00", " end"],
    [long, " \t", "\r", "\n", "=", "==", "\n"],
    [long + " [doc]", "\n\n", "[doc]: /url"],
    ["[" + "x".repeat(300) + "]: ", "/doc"],
    ["::: " + " ".repeat(300), "tip", " 标题", "\n正文\n:::"],
    ["--" + " ".repeat(300), "-"],
  ]) check(md, prefix, parts);
});

test("linkification and typographic replacements keep their full inline context", () => {
  const md = createMarkdown({ markdown: { linkify: true, typographer: true } });
  const events = check(md, long + " https://example.", ["org", "/docs", " ..", ".", " (c)"]);
  assert.ok(events.every(e => !e.blockPatch));
});
