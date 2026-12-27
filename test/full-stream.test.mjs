import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { createDomSink } from "markdown-it-docu-press/dom";

test("full streams keep native patches, then settle global dependencies once", async () => {
  let parses = 0;
  const md = await createFullMarkdown({
    setup(parser) {
      parser.core.ruler.push("count", () => { parses++; });
    },
  });
  const root = new JSDOM("<article></article>").window.document.querySelector("article");
  const sink = createDomSink(root);
  let html = "", done = 0, cost = 0;
  const stream = md.createStream({
    debounceMs: 0,
    onUpdate(event) {
      const { start, deleteCount, html: insertion } = event.patch;
      html = html.slice(0, start) + insertion + html.slice(start + deleteCount);
      assert.equal(html, event.html);
      sink(event);
      cost += event.parsedLength;
      done += Number(event.done);
    },
  });
  const source = "first\n\n[toc]\n\n## Test\n\n- [x] done\n\n$x^2$[^x]\n\n" + "连续的中文段落".repeat(500);
  const last = "\n\n[^x]: note";
  stream.push(source.slice(0, 20));
  const first = root.firstChild;
  for (let i = 20; i < source.length; i += 32) stream.push(source.slice(i, i + 32));
  assert.equal(parses, 0);
  assert.ok(cost < source.length * 5);
  assert.match(stream.flush(), /\[x\] done/);
  const result = stream.end(last);
  assert.equal(stream.end(), result);
  assert.throws(() => stream.push("late"), /closed/);
  assert.equal(await result, html);
  assert.equal(stream.html, html);
  assert.equal(root.firstChild, first);
  assert.ok(root.querySelector("input:checked"));
  assert.ok(root.querySelector(".katex"));
  assert.ok(root.querySelector(".footnote-backref"));
  assert.ok(root.querySelector('.article-outline-link[href="#test"]'));
  assert.equal(await stream.end(), html);
  assert.equal(done, 1);
  assert.equal(parses, 1);
  assert.equal(html, await md.render(source + last));
  stream.dispose();
  assert.equal(stream.html, "");
});

test("a buffered end includes outstanding text and never leaks a late preview", async () => {
  const md = await createFullMarkdown();
  const events = [];
  const stream = md.createStream({ debounceMs: 5, onUpdate: e => events.push(e) });
  stream.push("**abc");
  stream.push("de");
  assert.equal(stream.html, "");
  assert.equal(await stream.end("**"), "<p><strong>abcde</strong></p>\n");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(events.map(e => e.done), [true]);
  await assert.rejects(stream.end("late"), /closed/);
});

test("cancel before or during the full pass without updating detached targets", async () => {
  let calls = 0, updates = 0;
  const md = await createFullMarkdown({ setup() { calls++; } });
  for (const during of [false, true]) {
    const stream = md.createStream({ onUpdate() { updates++; } });
    stream.push("~~~js\nlet value=1\n~~~");
    const end = stream.end();
    if (during) await Promise.resolve();
    stream.dispose();
    assert.equal(await end, "");
    assert.equal(stream.flush(), "");
    assert.throws(() => stream.push("more"), /closed/);
  }
  assert.equal(calls, 1);
  assert.equal(updates, 0);
});

test("custom fences, components and raw HTML are only used in the full pass", async () => {
  const md = await createFullMarkdown({
    markdown: { html: true },
    components: { note: ({html}) => "<section>" + html + "</section>" },
    fences: { js: ({code}) => "<kbd>" + code.trim() + "</kbd>" },
  });
  const stream = md.createStream();
  stream.push("::: note\n<b>value</b>\n\n~~~js\ncode\n~~~\n:::");
  assert.match(stream.flush(), /&lt;b&gt;/);
  assert.doesNotMatch(stream.html, /<section>|<kbd>|<b>/);
  assert.match(await stream.end(), /<section>.*<b>value<\/b>.*<kbd>code<\/kbd>.*<\/section>/s);
  const basic = await createFullMarkdown({ shiki: false });
  assert.match(await basic.render("~~~js\n42\n~~~"), /<pre><code class="language-js">/);
});

test("a failed final render rejects once without sending a success event", async () => {
  const md = await createFullMarkdown({ setup() { throw new Error("failed plugin"); } });
  const stream = md.createStream({ onUpdate: () => assert.fail("unexpected event") });
  await assert.rejects(stream.end("fail"), /failed plugin/);
  assert.throws(() => stream.push("more"), /closed/);
  stream.dispose();
});
