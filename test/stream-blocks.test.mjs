import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

test("literal code deltas never reinterpret data or bypass a custom renderer", () => {
  const prefix = "~~~ts\n" + "const x = a < b && b > 0;\n".repeat(14);
  const md = createMarkdown({ classes: { pre: "block", code: "literal" } });
  for (const start of [prefix, prefix.replace("~~~", "~~~~"), prefix.replaceAll("\n", "\r\n")]) {
    const edits = [];
    let source = "", previous = "";
    const stream = md.createStream({ debounceMs: 0, onUpdate({ html, patch, blockPatch }) {
      previous = previous.slice(0, patch.start) + patch.html + previous.slice(patch.start + patch.deleteCount);
      assert.equal(previous, html);
      assert.equal(html, md.render(source));
      if (blockPatch) edits.push(blockPatch);
    } });
    for (const part of [start, "<img>", "\u0000&\ud83d", "\ude80", "\r", "\n", "  ", "\t", "if", "  ", "\n  ", "\n", "~~", "~", "~", "\n\n", "done"]) {
      source += part;
      stream.push(part);
    }
    assert.equal(stream.end(), md.render(source));
    assert.deepEqual(edits[0], { kind: "code", text: "<img>" });
  }

  for (const options of [
    { fences: { ts: ({ code }) => String(code.length) } },
    { markdown: { highlight: code => String(code.length) } },
    { setup(parser) { parser.renderer.rules.fence = tokens => String(tokens[0].content.length); } },
  ]) {
    const custom = createMarkdown(options);
    const stream = custom.createStream({ debounceMs: 0, incremental: true });
    stream.push(prefix);
    assert.equal(stream.end("more"), custom.render(prefix + "more"));
  }
});

test("a table delimiter can reinterpret a fence info string containing a pipe", () => {
  const md = createMarkdown();
  const source = "~~~ts|" + "a".repeat(300) + "\n-";
  const stream = md.createStream({ debounceMs: 0 });
  stream.push(source);
  assert.match(stream.html, /^<pre>/);
  assert.equal(stream.end("|-"), md.render(source + "|-"));
  assert.match(stream.html, /^<table>/);
});

test("a cursor starts before trailing indentation and waits through a split CRLF", () => {
  const md = createMarkdown();
  for (const start of ["\n  ", "\r", "\r\n\t", "\r   ", "\n\t"]) {
    let source = "~~~\n" + "x".repeat(300) + start;
    const stream = md.createStream({ debounceMs: 0 });
    stream.push(source);
    for (const part of ["\n  ", "\t", "foo\r", "\n", "    ", "bar", "\n", "~~~"]) {
      source += part;
      stream.push(part);
      assert.equal(stream.html, md.render(source));
    }
    stream.dispose();
  }
});

test("optional delayed highlighting escapes the preview and highlights closed or unfinished code on completion", () => {
  for (const close of [true, false]) {
    const calls = [];
    const md = createMarkdown({ markdown: { highlight: code => {
      calls.push(code);
      return "<b>highlight</b>";
    } } });
    const source = "~~~ts\n" + "<script>\n".repeat(40);
    const stream = md.createStream({ debounceMs: 0, deferHighlight: true });
    stream.push(source);
    stream.push("&more\n");
    assert.match(stream.html, /&lt;script&gt;/);
    assert.equal(calls.length, 0);
    if (close) stream.push("~~~\n\n");
    assert.equal(calls.length, close ? 1 : 0);
    const html = stream.end();
    assert.match(html, /<b>highlight<\/b>/);
    assert.equal(calls.length, 1);
    assert.equal(html, md.render(source + "&more\n" + (close ? "~~~\n\n" : "")));
  }
});

test("a streamed table can terminate with a paragraph, another block, or a late reference", () => {
  const md = createMarkdown({ classes: { tr: "row", td: "value" } });
  const table = "a|b\n:-|-:\n" + "value|[x]\n".repeat(80);
  for (const suffix of ["\nnext", "# Title", "\n[x]: /target", "~~~js\n<text>", "::: tip\ninfo\n:::"]) {
    let source = "";
    let previous = "";
    const events = [];
    const stream = md.createStream({ debounceMs: 0, onUpdate(e) {
      const { start, deleteCount, html } = e.patch;
      previous = previous.slice(0, start) + html + previous.slice(start + deleteCount);
      assert.equal(e.html, md.render(source));
      assert.equal(e.html, previous);
      events.push(e);
    } });
    for (const delta of ["intro\n\n", table, "a|", "b\n", suffix]) {
      source += delta;
      stream.push(delta);
    }
    stream.end();
    assert.equal(events[2].blockPatch?.retain, 80);
    assert.ok(events[2].parsedLength < 20);
    if (suffix === "# Title") assert.equal(events[4].parsedLength,
      table.length + "a|b\n".length + suffix.length + "a|b\n:-|-:\n".length + suffix.length);
  }
});
