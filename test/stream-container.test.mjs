import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";
import { resumeContainer } from "../dist/stream-container.js";

const paragraphs = "**checked** [doc]\n\n".repeat(24);
const nested = "::: details Root | <&>\n## First\n\n:::: tip Inner\n\n::: info\n\n" + paragraphs;

function verify(md, parts) {
  const events = [];
  let source = "", previous = "";
  const stream = md.createStream({ debounceMs: 0, onUpdate(update) {
    const { start, deleteCount, html } = update.patch;
    previous = previous.slice(0, start) + html + previous.slice(start + deleteCount);
    assert.equal(update.html, previous);
    assert.equal(update.html, md.render(source));
    events.push(update);
  } });
  for (const part of parts) {
    source += part;
    stream.push(part);
  }
  stream.end();
  return events;
}

test("a three-level container reparses only its marker widths and unfinished blocks", () => {
  const md = createMarkdown({ classes: { p: "text" } });
  const events = verify(md, [
    nested, "a", "b\n\n", ":::", " warning child\ntext\n:::\n\n", "next",
    "\n\n~~~js\n:::\n~~~\n\n", "| x | y |\n|---|---|\n| a |\n\n", "done",
    "\n:::\n:::\n", "\n::::\n:::\n\n", "after",
  ]);
  assert.deepEqual(events[1].blockPatch, {
    kind: "container", depth: 3, retain: 24, html: '<p class="text">a</p>\n',
  });
  assert.equal(events[3].blockPatch.retain, 25);
  assert.equal(events[5].blockPatch.retain, 26);
  assert.equal(events[8].blockPatch.retain, 29);
  for (const update of events.slice(1, 9)) assert.ok(update.parsedLength < 100);
});

test("a growing inner container gets its own boundary, then a late link invalidates both", () => {
  const md = createMarkdown();
  const events = verify(md, [
    "::: details Outer\n" + paragraphs, "::: tip Inner\n" + paragraphs,
    "[doc]", "\n\n[doc]: /resolved", "\n\n:::\n:::\n",
  ]);
  assert.equal(events[1].blockPatch.depth, 1);
  assert.equal(events[2].blockPatch.depth, 2);
  assert.ok(events[2].parsedLength < 50);
  assert.equal((events[3].html.match(/href="\/resolved"/g) ?? []).length, 49);
});

test("final closing lines reuse each built-in wrapper until a sibling follows", () => {
  const partial = verify(createMarkdown(), [nested, ":::", " ordinary text", "\n\nmore"]);
  assert.match(partial[2].html, /<p>::: ordinary text<\/p>/);
  const events = verify(createMarkdown(), [nested, "final", "\n:::\n::::\n:::\n\n", "outside"]);
  assert.equal(events[2].blockPatch.depth, 3);
  assert.ok(events[2].parsedLength < 64);
  assert.equal(events[3].blockPatch, undefined);
  assert.match(events[3].html, /<\/details>\n<p>outside<\/p>\n$/);
});

test("nested mixed content agrees at arbitrary cuts, including split line endings and list indentation", () => {
  const md = createMarkdown({ markdown: { maxNesting: 6, xhtmlOut: true, linkify: true } });
  const source = "> ::: tip\n> quote\n> :::\n\n- item\n  - nested\n\n::: warning\n\n"
    + "a|b\n:-|-:\nshort\n\n~~~\n:::\n~~~\n\n::: details\n*inner*\n:::\n:::\n\n"
    + ":::\n::::\n:::\n\ntail";
  for (const [newline, width] of [["\r\n", 3], ["\r", 11], ["\n", 19]]) {
    const text = source.replaceAll("\n", newline);
    const chunks = [nested.replaceAll("\n", newline)];
    for (let i = 0; i < text.length; i += width) chunks.push(text.slice(i, i + width));
    verify(md, chunks);
  }
});

test("a mutable table does not spend the shared missing-cell allowance twice", () => {
  let md;
  createMarkdown({ setup(parser) { md = parser; } });
  const env = { tableCellBudget: 2 };
  const start = "x|y\n-|-\n";
  let source = nested + start + "short\n\n";
  const tokens = md.parse(source, env);
  const cursor = resumeContainer(md, source, tokens, env, md.renderer.render(tokens, md.options, env));
  assert.equal(env.tableCellBudget, 1);
  for (const chunk of ["intro\n\n" + start + "a", "|b\n", "short\n\n", start + "again\n\n"]) {
    source += chunk;
    const result = cursor.advance(source, chunk);
    assert.equal(result.html, md.render(source, { tableCellBudget: 2 }));
  }
});

test("a custom component keeps control of its full body and closed state", () => {
  const md = createMarkdown({ components: {
    info: ({ closed, html }) => '<section data-closed="' + closed + '">' + html + "</section>",
  } });
  const events = verify(md, [nested, "more", "\n:::", "\n::::\n:::\n"]);
  assert.ok(events.every(e => !e.blockPatch));
  assert.match(events[1].html, /data-closed="false"/);
  assert.match(events[2].html, /data-closed="true"/);
});
