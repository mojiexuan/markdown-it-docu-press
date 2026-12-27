import assert from "node:assert/strict";
import { test } from "node:test";
import MarkdownIt from "markdown-it";
import { createMarkdown } from "markdown-it-docu-press";
import { resumeTable } from "../dist/stream-table.js";

function start(md, source, env = {}) {
  return resumeTable(md, source, md.parse(source, env), env);
}

const header = "| A | B |\n| :- | -: |\n";

test("only the header, mutable row and newly appended rows reach the parser", () => {
  const md = new MarkdownIt();
  const prefix = header + "| a | b |\n".repeat(120);
  const cursor = start(md, prefix + "one|");
  const parsed = [];
  const parse = md.parse.bind(md);
  md.parse = (text, env) => {
    parsed.push(text);
    return parse(text, env);
  };
  const first = cursor.advance(prefix + "one|two\nthree|");
  const second = cursor.advance(prefix + "one|two\nthree|four\n");
  assert.deepEqual(parsed, [header + "one|two\nthree|", header + "three|four\n"]);
  assert.equal(first.parsedLength, parsed[0].length);
  assert.equal(second.parsedLength, parsed[1].length);
  assert.equal(first.retain, 120);
  assert.equal(second.retain, 121);
});

test("table HTML and row replacements match full rendering on every delta", () => {
  // Obtain the parser with DocuPress's built-in component and class rules.
  let md;
  createMarkdown({
    markdown: { linkify: true, typographer: true, xhtmlOut: true },
    classes: { table: "grid", tbody: "body", tr: "row", th: "key", td: "cell", img: "icon" },
    setup(parser) { md = parser; },
  });
  let source = header.replaceAll("\n", "\r\n") + "| one | **two** |\r";
  const cursor = start(md, source);
  const body = html => html.match(/<tbody class="body">\n([\s\S]*)<\/tbody>/)[1];
  let rows = body(md.render(source));
  for (const chunk of [
    "\n", "| a \\", "| b | **strong", "** |\n|", " \ud83d", "\ude80 | ![x](/x) |\r",
    "\n| short |\n| long | more | ignored |\n", "| https://example.org", " | ... |",
  ]) {
    source += chunk;
    const result = cursor.advance(source);
    assert.ok(result, JSON.stringify(chunk));
    const expected = md.render(source);
    assert.equal(result.html, expected);
    const previous = rows.match(/<tr [\s\S]*?<\/tr>\n/g);
    rows = previous.slice(0, result.retain).join("") + result.rows;
    assert.equal(rows, body(expected));
  }
  assert.equal(cursor.advance(source + "\n::: tip\ntext"), undefined);
});

test("table reuse declines ambiguous boundaries, references and exhausted budgets", () => {
  const md = new MarkdownIt();
  const source = header + "x|y\n";
  for (const text of [header, header + "x|y", "intro\n\n" + source, source + "\n", source + "\n" + source]) {
    assert.equal(start(md, text), undefined, JSON.stringify(text));
  }
  assert.equal(start(md, source, { references: {} }), undefined);
  for (const delta of ["\n", " \t", "# title", "- list", "> quote", "    code", "~~~", "\n[x]: /url"]) {
    assert.equal(start(md, source).advance(source + delta), undefined, JSON.stringify(delta));
  }
  const limited = start(md, source, { tableCellBudget: 2 });
  assert.equal(limited.advance(source + "short\n").html, md.render(source + "short\n"));
  assert.equal(limited.advance(source + "short\nagain\n"), undefined);
});
