import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createMarkdown } from "markdown-it-docu-press";
import { createDomSink } from "markdown-it-docu-press/dom";

test("a retained DOM node keeps its identity, user state and listener through completion", () => {
  const { document } = new JSDOM("<article>placeholder</article>").window;
  const target = document.querySelector("article");
  const stream = createMarkdown().createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
  stream.push("::: details A\nhello\n:::");
  const details = target.querySelector("details");
  details.open = true;
  let clicks = 0;
  details.addEventListener("click", () => clicks++);
  stream.push("\n\n");
  stream.push("next");
  stream.push(" **bo");
  stream.push("ld**");
  stream.end();
  assert.equal(details, target.querySelector("details"));
  assert.ok(details.open);
  details.click();
  assert.equal(clicks, 1);
  assert.equal(target.querySelector("strong").textContent, "bold");
  assert.doesNotMatch(target.textContent, /placeholder/);
});

test("the DOM matches a fresh render across new commits, late references and unfinished input", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const control = document.createElement("div");
  const apply = createDomSink(target);
  const md = createMarkdown();
  const stream = md.createStream({ debounceMs: 0, onUpdate(update) {
    apply(update);
    control.innerHTML = update.html;
    assert.equal(target.innerHTML, control.innerHTML);
  } });
  for (const delta of [
    "# Hi", "\n", "\n", "para", "graph\n\nsecond", " line\n\nthird\n\n", "::: tip\n",
    "a", "\n\nb\n", ":::\n\nc", "\n\n", "[](https://example.org) [doc]\n\n", "next\n\n",
    "[doc]: /x", "yz", "\n\n", "~~~\n<unsafe>", "\n~~~",
  ]) stream.push(delta);
  stream.end();
});

test("table, list and code edits preserve unchanged nodes and match a fresh DOM", () => {
  const { document } = new JSDOM().window;
  const md = createMarkdown();
  for (const [kind, selector, initial, deltas] of [
    ["table", "tbody tr", "a|b\n:-|-:\n" + "one|two\n".repeat(45), ["x|", "y\n", "a|x\n", "\n\nend"]],
    ["list", "li", "- hello\n".repeat(45), ["- w", "ord", "\n- more", "\n\nend"]],
    ["code", "code", "~~~ts\n" + "hello\n".repeat(45), ["<img>", "&amp;", "\n", "~~~\n\nend"]],
  ]) {
    const target = document.createElement("div");
    const control = document.createElement("div");
    const apply = createDomSink(target);
    const edits = [];
    const stream = md.createStream({ debounceMs: 0, onUpdate(update) {
      if (update.blockPatch) edits.push(update.blockPatch.kind);
      apply(update);
      control.innerHTML = update.html;
      assert.equal(target.innerHTML, control.innerHTML);
    } });
    stream.push("before\n\n");
    stream.push(initial);
    const first = target.querySelector(selector);
    assert.ok(first);
    for (const part of deltas) {
      stream.push(part);
      assert.equal(target.querySelector(selector), first);
    }
    stream.end();
    assert.equal(edits[0], kind);
    assert.equal(target.querySelector("img"), null);
  }
});

test("fallback rendering updates links but preserves open details, its listeners and nearby headings", () => {
  const { document } = new JSDOM().window;
  for (const options of [{}, { setup() {} }, { markdown: { html: true } }]) {
    const target = document.createElement("div");
    const md = createMarkdown(options);
    const stream = md.createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
    stream.push("::: details More\n[link][ref]\n:::\n\n## Head\n\n");
    const details = target.querySelector("details");
    const heading = target.querySelector("h2");
    details.open = true;
    let clicked = false;
    heading.onclick = () => { clicked = true; };
    stream.push("next\n\n");
    stream.push("[ref]: /first");
    stream.end("-page");
    assert.equal(target.querySelector("details"), details);
    assert.ok(details.open);
    assert.equal(details.querySelector("a").getAttribute("href"), "/first-page");
    assert.equal(target.querySelector("h2"), heading);
    heading.click();
    assert.ok(clicked);
  }
});

test("a final delta and repeated text patches do not duplicate a mutable block", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const md = createMarkdown();
  const stream = md.createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
  stream.push("intro");
  stream.push("\n\n- item\n- ");
  stream.push("tail\n\nnext");
  stream.push("\n\n~~~js\n" + "hello\n".repeat(60));
  stream.push("more");
  const html = stream.end(" text");
  assert.equal(target.innerHTML, html);
});

test("a renderer can change its requested details state and nested template contents", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const md = createMarkdown({ markdown: { html: true }, components: {
    fold: ({ closed, html }) => "<details" + (closed ? "" : " open") + ">" + html + "</details>",
  } });
  const stream = md.createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
  stream.push("::: fold\nbody\n");
  assert.ok(target.querySelector("details").open);
  stream.push(":::");
  assert.ok(!target.querySelector("details").open);
  stream.push("\n\n<div><template>foo");
  stream.end("bar</template></div>");
  assert.equal(target.querySelector("template").content.textContent, "foobar");
});

test("prose appends keep stable inline nodes and limit edits to short text runs", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const md = createMarkdown();
  const stream = md.createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
  let text = "**label** " + "a".repeat(20000);
  stream.push(text);
  const original = target.querySelector("p").lastChild;
  const label = target.querySelector("strong");
  for (const chunk of ["b".repeat(4095) + "\ud83d", "\ude80", "c", " <x", ">", " **done**", "\n\nnext"]) {
    text += chunk;
    stream.push(chunk);
    assert.equal(target.querySelector("strong"), label);
    const expected = document.createElement("div");
    expected.innerHTML = md.render(text);
    assert.equal(target.innerHTML, expected.innerHTML);
    if (chunk === "c") {
      assert.equal(original.length, 20001);
      assert.ok(original.nextSibling.data.endsWith("🚀"));
    }
  }
  stream.end();
});

test("nested container patches reuse each stable child and update only the inner suffix", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const control = document.createElement("div");
  const md = createMarkdown();
  const sink = createDomSink(target);
  let text = "", edits = 0;
  const stream = md.createStream({ debounceMs: 0, onUpdate(update) {
    if (update.blockPatch?.kind === "container") edits++;
    sink(update);
    control.innerHTML = md.render(text);
    assert.equal(target.innerHTML, control.innerHTML);
  } });
  let child;
  for (const chunk of [
    "::: details Outer\n::: tip\n::: info\n" + "a **b**\n\n".repeat(80),
    "in progress", "\n\n", "::: warning\nx\n:::\n\n", "more\n", ":::", " text", "\n:::\n:::\n:::", "\n\nlast",
  ]) {
    text += chunk;
    stream.push(chunk);
    child ??= target.querySelector("strong");
    assert.equal(target.querySelector("strong"), child);
  }
  stream.end();
  assert.ok(edits > 4);
});

test("a nested details can change its initial state to match a previous user toggle", () => {
  const { document } = new JSDOM().window;
  const target = document.createElement("div");
  const md = createMarkdown({ setup() {}, components: {
    fold: ({ closed }) => "<div><details" + (closed ? " open" : "") + "><summary>topic</summary>body</details></div>",
  } });
  const stream = md.createStream({ debounceMs: 0, onUpdate: createDomSink(target) });
  stream.push("::: fold\n");
  target.querySelector("details").open = true;
  stream.push(":::");
  target.querySelector("details").open = false;
  stream.end("\n\nnext");
  assert.equal(target.querySelector("details").open, false);
});
