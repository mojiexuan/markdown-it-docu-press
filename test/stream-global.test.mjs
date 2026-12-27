import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

test("deferred global rules see the entire document once, including a flushed final paragraph", () => {
  let calls = 0;
  const md = createMarkdown({ setup(parser) {
    parser.core.ruler.push("count", ({ tokens, env }) => {
      calls++;
      env.total = tokens.filter(t => t.type === "heading_open").length;
    });
    parser.renderer.rules.heading_open = (tokens, i, options, env) => '<h2 data-total="' + env.total + '">';
  } });
  let html = "";
  const events = [];
  const st = md.createStream({ debounceMs: 0, deferPlugins: true, onUpdate(event) {
    const { start, deleteCount, html: insert } = event.patch;
    html = html.slice(0, start) + insert + html.slice(start + deleteCount);
    assert.equal(event.html, html);
    events.push(event);
  } });
  const part = "## a\n\n" + "hello\n\n".repeat(100);
  st.push(part);
  st.push("## b");
  assert.equal(calls, 0);
  assert.equal(html, createMarkdown().render(part + "## b"));
  assert.equal(events[1].parsedLength, 4);
  const final = st.end();
  assert.equal(st.end(), final);
  assert.equal(calls, 1);
  assert.equal(events[2].patch.start, 0);
  assert.equal(events[2].parsedLength, part.length + 4);
  assert.equal(final, md.render(part + "## b"));
  assert.match(final, /data-total="2"/);
});

test("native previews disable raw HTML and custom renderers, including across streams", () => {
  const md = createMarkdown({
    markdown: { html: true, highlight: () => "<b>highlight</b>" },
    fences: { unsafe: () => "<i>custom</i>" },
    classes: { p: "body" },
    components: { tip: () => "<span>custom</span>" },
    setup(parser) { parser.renderer.rules.html_inline = () => ""; },
  });
  const input = "a <img src='x'>\n\n::: tip\nhi\n:::\n\n~~~unsafe\n<x>\n~~~\n\n~~~js\ncode\n~~~";
  for (const incremental of [true, false]) {
    const st = md.createStream({ debounceMs: 0, deferPlugins: true, incremental });
    st.push(input);
    assert.doesNotMatch(st.html, /<img|<i>|<span>|<b>/);
    assert.match(st.html, /class="body"/);
    assert.match(st.html, /&lt;img/);
    assert.equal(st.end(), md.render(input));
  }
});

test("failed final plugin pass can be retried and disposal never runs plugins", () => {
  let calls = 0;
  const md = createMarkdown({ setup(parser) {
    parser.core.ruler.push("fail-once", () => { if (++calls === 1) throw Error("retry"); });
  } });
  const a = md.createStream({ deferPlugins: true, debounceMs: 0 });
  const b = md.createStream({ deferPlugins: true, debounceMs: 0 });
  b.push("discard me");
  b.dispose();
  const first = "foo\n\n" + "a".repeat(600);
  a.push(first);
  const prev = a.html;
  assert.throws(() => a.end("bar"), /retry/);
  assert.equal(a.html, prev);
  assert.equal(a.end(), md.render(first + "bar"));
  assert.equal(calls, 3);
});

test("a stable definition restores caching and new definitions still rewrite earlier links", () => {
  const md = createMarkdown();
  let text = "", html = "";
  const costs = [];
  const s = md.createStream({ debounceMs: 0, onUpdate(e) {
    const { start, deleteCount, html: part } = e.patch;
    html = html.slice(0, start) + part + html.slice(start + deleteCount);
    costs.push(e.parsedLength);
    assert.equal(e.html, md.render(text));
    assert.equal(html, e.html);
  } });
  for (const chunk of [
    "[a] [b]\n\n" + "abc\n\n".repeat(600), "[a]: /site", "\n 'title'\n\nbody\n\n", "read [a]\n\n",
    "[b]: /other\n\n", "hello [b]\n\n", "[a]: /duplicate\n\nmore\n\n", "![a]\n\n",
    "[c]: /see\n\n[c]", " and [a]", "\n\n", "[c]",
  ]) {
    text += chunk;
    s.push(chunk);
  }
  s.end();
  assert.equal(costs[3], "read [a]\n\n".length);
  assert.equal(costs[7], "![a]\n\n".length);
});

test("a hidden reference definition keeps its indented continuation in context", () => {
  const md = createMarkdown();
  for (const newline of ["\n", "\r\n"]) {
    const first = ["# T", "[a]: /u", "    code", ""].join(newline);
    const stream = md.createStream({ debounceMs: 0 });
    stream.push(first);
    assert.equal(stream.end("b"), md.render(first + "b"));

    const updates = [];
    const continued = md.createStream({ debounceMs: 0, onUpdate: e => updates.push(e) });
    let text = "";
    for (const chunk of [first, "b", newline + newline, "read [a]"]) {
      text += chunk;
      continued.push(chunk);
      assert.equal(continued.html, md.render(text));
    }
    assert.equal(updates.at(-1).parsedLength, "read [a]".length);
    assert.equal(continued.end(), md.render(text));
  }
});

test("reference expansion limits are shared across committed blocks and changing lengths", () => {
  const md = createMarkdown();
  let source = "[x]: /" + "t".repeat(5999) + "\r\n\r\n";
  const stream = md.createStream({ debounceMs: 0 });
  stream.push(source);
  for (const delta of [...Array(25).fill("[x]\r\n\r\n"), "a".repeat(105000) + "\n\n", "[x]\n\n", "[x]"]) {
    source += delta;
    stream.push(delta);
    assert.ok(stream.html === md.render(source));
  }
  assert.ok(stream.end() === md.render(source));
});
