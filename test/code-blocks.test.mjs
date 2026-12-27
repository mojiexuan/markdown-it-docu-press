import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { mountCodeBlocks } from "markdown-it-docu-press/dom";

const first = '~~~ts [TypeScript] icon=ts file="src/my app.ts" {1} /answer/\nconst answer = 42;\nnext();\n~~~';
const second = "~~~vue [Vue 3] icon=vue\n<template>Hello</template>\n~~~";
const group = ["::: code-group Framework", first, second, ":::"].join("\n\n");

test("the browser side-effect import survives bundling and runs after the article is parsed", async t => {
  const { outputFiles, warnings } = await build({
    stdin: { contents: 'import "markdown-it-docu-press/code-controls.js";', resolveDir: process.cwd() },
    bundle: true, minify: true, write: false, platform: "browser",
  });
  assert.deepEqual(warnings, []);
  const { window } = new JSDOM("", { runScripts: "outside-only" });
  t.after(() => window.close());
  const md = await createFullMarkdown({ shiki: false });
  const html = await md.render(group);
  // Simulate a classic script in <head> without defer.
  const { document } = window;
  Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
  window.eval(outputFiles[0].text);
  document.body.innerHTML = html;
  document.dispatchEvent(new window.Event("DOMContentLoaded"));
  assert.equal(document.querySelectorAll('[role="tab"]').length, 2);
  assert.equal(document.querySelectorAll(".dp-code-copy").length, 2);
});

test("full renderers localize built-in notices without changing user titles or adjacent documents", async () => {
  const en = await createFullMarkdown({ language: "en-US" });
  const zh = await createFullMarkdown();
  const sample = "> [!note]\n> Text\n\n:::: details\n::: tip My tip\nText\n:::\n::::";
  const [first, second] = await Promise.all([en.render(sample), zh.render(sample)]);
  const labels = html => Array.from(JSDOM.fragment(html).querySelectorAll(
    ".markdown-alert-title, .custom-container-title"), el => el.textContent);
  assert.deepEqual(labels(first), ["Note", "Details", "My tip"]);
  assert.deepEqual(labels(second), ["注", "详情", "My tip"]);
});

test("code groups preserve Shiki annotations, filenames and readable panels before hydration", async () => {
  const md = await createFullMarkdown();
  const source = ":::: details Example\n" + group + "\n::::";
  const stream = md.createStream({ debounceMs: 0 });
  stream.push(source.slice(0, -8));
  assert.doesNotMatch(stream.flush(), /dp-code-group|shiki/);
  const html = await stream.end(source.slice(-8));
  assert.equal(html, await md.render(source));
  const body = JSDOM.fragment(html);
  const panels = body.querySelectorAll("details .dp-code-group > .dp-code");
  assert.deepEqual(Array.from(panels, el => el.dataset.tab), ["TypeScript", "Vue 3"]);
  assert.equal(body.querySelector("[hidden], button"), null);
  assert.equal(panels[0].querySelector(".dp-code-name").lastChild.textContent, "src/my app.ts");
  assert.ok(panels[0].querySelector('.dp-code-icon[data-icon="ts"][aria-hidden="true"]'));
  assert.equal(panels[0].querySelector(".dp-code-lang").textContent, "ts");
  assert.equal(panels[0].querySelector("pre.shiki .highlighted .highlighted-word").textContent, "answer");
  assert.equal(panels[1].querySelector("code").textContent.trim(), "<template>Hello</template>");
});

test("compact fence metadata keeps the same language for custom renderers, native code and highlight callbacks", async () => {
  const metadata = '{1} [Diagram] icon=ts file="example diagram.ts"';
  const source = "~~~ts" + metadata + "\nx\n~~~";
  const seen = [];
  const custom = await createFullMarkdown({
    fences: { ts: ({ language, meta }) => { seen.push([language, meta]); return "<pre>custom</pre>"; } },
  });
  assert.equal((await custom.render(source)).trim(), "<pre>custom</pre>");
  await custom.render("~~~ts{2}\nx\n~~~");
  await custom.render("~~~ts[Diagram]\nx\n~~~");
  assert.deepEqual(seen, [["ts", metadata], ["ts", "{2}"], ["ts", "[Diagram]"]]);

  const plain = await createFullMarkdown({ shiki: false });
  const body = JSDOM.fragment(await plain.render(source));
  assert.equal(body.querySelector("code").className, "language-ts");
  assert.equal(body.querySelector(".dp-code-name").lastChild.textContent, "example diagram.ts");

  const callback = await createFullMarkdown({
    markdown: { highlight(_, lang, meta) { seen.push([lang, meta]); return "highlighted"; } },
  });
  let original;
  const result = await callback.renderPage(source, { transformTokens(tokens) { original = tokens[0]; } });
  assert.match(result.content, /<code class="language-ts">highlighted<\/code>/);
  assert.deepEqual(seen.at(-1), ["ts", metadata]);
  assert.equal(original.info, "ts" + metadata);
});

test("file captions support dynamic route segments alongside Shiki line ranges", async () => {
  const md = await createFullMarkdown();
  const body = JSDOM.fragment(await md.render("~~~ts{1} [pages/[id]/[name].ts] icon=ts\nconst id = 1;\n~~~"));
  assert.equal(body.querySelector(".dp-code-name").lastChild.textContent, "pages/[id]/[name].ts");
  assert.ok(body.querySelector("pre.shiki .line.highlighted"));
});

test("group titles, tab labels, icons and filenames remain plain text after mounting", async () => {
  const md = await createFullMarkdown({ shiki: false });
  const source = [
    '::: code-group <img onerror="evil">', '~~~js ["><img src=x>] icon="<script>" file="a & <b>.js"',
    "<iframe>", "~~~", "", second, ":::",
  ].join("\n");
  const { document } = new JSDOM(await md.render(source)).window;
  const dispose = mountCodeBlocks(document);
  assert.equal(document.querySelector("img,script,iframe,b,[onerror]"), null);
  assert.equal(document.querySelector('[role="tablist"]').getAttribute("aria-label"), '<img onerror="evil">');
  assert.equal(document.querySelector('[role="tab"]').lastChild.textContent, '"><img src=x>');
  assert.equal(document.querySelector(".dp-code-name").lastChild.textContent, "a & <b>.js");
  assert.equal(document.querySelector("code.language-js").textContent.trim(), "<iframe>");
  dispose();
});

test("opt-out keeps highlighting and mixed or custom fences never hide content in tabs", async () => {
  const plain = await createFullMarkdown({ codeBlocks: false });
  const body = JSDOM.fragment(await plain.render(first));
  assert.equal(body.querySelector(".dp-code"), null);
  assert.ok(body.querySelector("pre.shiki .highlighted"));
  const custom = await createFullMarkdown({ fences: { ts: () => "<pre>Custom</pre>" } });
  const output = JSDOM.fragment(await custom.render(group));
  assert.equal(output.querySelector(".dp-code-group"), null);
  assert.equal(output.querySelector("pre").textContent, "Custom");
  assert.equal(output.querySelector(".dp-code-lang").textContent, "vue");
  const native = await createFullMarkdown({ shiki: false });
  const mixed = JSDOM.fragment(await native.render(group.replace(second, "**more**\n\n" + second)));
  assert.equal(mixed.querySelector(".dp-code-group"), null);
  assert.equal(mixed.querySelector("strong").textContent, "more");
  assert.equal(mixed.querySelectorAll("pre code").length, 2);
});

test("groups handle click and keyboard navigation independently and restore the original DOM", async () => {
  const md = await createFullMarkdown({ shiki: false });
  const html = await md.render(group);
  const { document, KeyboardEvent } = new JSDOM("<article>" + html.repeat(2) + "</article>").window;
  const root = document.querySelector("article");
  const original = root.innerHTML;
  const dispose = mountCodeBlocks(root);
  mountCodeBlocks(root)();
  assert.equal(root.querySelectorAll('[role="tablist"]').length, 2);
  assert.equal(root.querySelectorAll(".dp-code-copy").length, 4);
  const [a, b, c, d] = root.querySelectorAll('[role="tab"]');
  const panel = tab => document.getElementById(tab.getAttribute("aria-controls"));
  assert.ok(a.querySelector('.dp-code-icon[data-icon="ts"]'));
  for (const tab of [a, b, c, d]) {
    assert.equal(panel(tab).getAttribute("aria-labelledby"), tab.id);
    assert.equal(panel(tab).getAttribute("role"), "tabpanel");
  }
  b.click();
  assert.deepEqual([a, b, c, d].map(tab => panel(tab).hidden), [true, false, false, true]);
  for (const [from, key, to] of [[b, "ArrowRight", a], [a, "ArrowLeft", b], [b, "Home", a], [a, "End", b]]) {
    from.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    assert.equal(document.activeElement, to);
    assert.equal(to.getAttribute("aria-selected"), "true");
    assert.equal(to.tabIndex, 0);
    assert.equal(from.tabIndex, -1);
    assert.equal(panel(to).hidden, false);
    assert.equal(panel(from).hidden, true);
  }
  dispose();
  dispose();
  assert.equal(root.innerHTML, original);
  mountCodeBlocks(root)();
  assert.equal(root.innerHTML, original);
});

test("copy extracts only highlighted code and ignores extra clicks while pending", async () => {
  const md = await createFullMarkdown();
  const { document, navigator } = new JSDOM('<html lang="en"><body>' + await md.render(first)).window;
  const writes = [];
  Object.defineProperty(navigator, "clipboard", { value: { async writeText(code) { writes.push(code); } } });
  const dispose = mountCodeBlocks(document);
  const button = document.querySelector(".dp-code-copy");
  assert.equal(button.getAttribute("aria-label"), "Copy code");
  button.click();
  button.click();
  await setImmediate();
  assert.deepEqual(writes, ["const answer = 42;\nnext();"]);
  assert.equal(button.hasAttribute("aria-busy"), false);
  assert.equal(document.querySelector('[role="status"]').textContent, "Copied");
  dispose();
});

test("the success check resets two seconds after the last copy, independently for each block", async t => {
  const md = await createFullMarkdown({ shiki: false });
  const { document, navigator } = new JSDOM(await md.render(first + "\n\n" + second)).window;
  const writes = [];
  Object.defineProperty(navigator, "clipboard", { value: { async writeText(code) { writes.push(code); } } });
  const dispose = mountCodeBlocks(document);
  t.after(dispose);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [a, b] = document.querySelectorAll(".dp-code-copy");
  const [statusA, statusB] = document.querySelectorAll('[role="status"]');
  a.focus();
  a.click();
  b.click();
  await setImmediate();
  assert.equal(statusA.textContent, "已复制");
  assert.equal(a.hasAttribute("data-copied"), true);
  assert.equal(a.getAttribute("aria-label"), "复制代码");
  assert.equal(a.disabled, false);
  assert.equal(document.activeElement, a);
  t.mock.timers.tick(1500);
  a.click();
  await setImmediate();
  assert.equal(writes.length, 3);
  assert.equal(writes[2], writes[0]);
  t.mock.timers.tick(500);
  assert.equal(b.hasAttribute("data-copied"), false);
  assert.equal(statusB.textContent, "");
  t.mock.timers.tick(1499);
  assert.equal(a.hasAttribute("data-copied"), true);
  t.mock.timers.tick(1);
  assert.equal(a.hasAttribute("data-copied"), false);
  assert.equal(statusA.textContent, "");
  assert.equal(a.title, "复制代码");
  a.click();
  await setImmediate();
  assert.equal(writes.length, 4);
  assert.equal(a.hasAttribute("data-copied"), true);
});

test("disposing pending copy controls prevents a late fallback from taking focus", async () => {
  const md = await createFullMarkdown({ shiki: false });
  const { document, navigator } = new JSDOM(await md.render(first)).window;
  let reject, attempts = 0;
  Object.defineProperty(navigator, "clipboard", { value: { writeText() {
    attempts++;
    return new Promise((_, fail) => { reject = fail; });
  } } });
  let fallback = false;
  document.execCommand = () => { fallback = true; return true; };
  const dispose = mountCodeBlocks(document);
  const button = document.querySelector(".dp-code-copy");
  button.click();
  dispose();
  reject(Error("denied"));
  await setImmediate();
  button.click();
  assert.equal(attempts, 1);
  assert.equal(fallback, false);
  assert.equal(document.querySelector(".dp-code-feedback"), null);
});

test("local copy fallback restores focus and reports success and failure", async () => {
  const md = await createFullMarkdown({ shiki: false });
  const { document, navigator } = new JSDOM(await md.render(second)).window;
  Object.defineProperty(navigator, "clipboard", { value: { async writeText() { throw Error("denied"); } } });
  const commands = [];
  document.execCommand = command => {
    const field = document.activeElement;
    commands.push([command, field.value.slice(field.selectionStart, field.selectionEnd)]);
    return commands.length === 1;
  };
  const dispose = mountCodeBlocks(document, { copy: "Copy", copied: "OK", failed: "Retry" });
  const button = document.querySelector(".dp-code-copy");
  assert.equal(button.title, "Copy");
  button.focus();
  for (const expected of ["OK", "Retry"]) {
    button.click();
    await setImmediate();
    assert.deepEqual(commands.at(-1), ["copy", "<template>Hello</template>"]);
    assert.equal(document.querySelector('[role="status"]').textContent, expected);
    assert.equal(button.hasAttribute("data-copied"), expected === "OK");
    assert.equal(button.getAttribute("aria-label"), "Copy");
    assert.equal(document.activeElement, button);
    assert.equal(document.querySelector("textarea"), null);
  }
  dispose();
});
