import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createMarkdown } from "markdown-it-docu-press";
import { createTypewriter } from "markdown-it-docu-press/typewriter";

function setup(options = {}, settings = {}, reduced = false) {
  const { window } = new JSDOM("<article>placeholder</article>");
  const target = window.document.querySelector("article");
  let frame, time = 0;
  window.requestAnimationFrame = cb => {
    assert.equal(frame, undefined);
    frame = cb;
    return 1;
  };
  window.cancelAnimationFrame = () => { frame = undefined; };
  window.matchMedia = () => ({ matches: reduced });
  const md = createMarkdown(options);
  const writer = createTypewriter(md, target, settings);
  const step = (ms = 24) => {
    const cb = frame;
    frame = undefined;
    time += ms;
    cb?.(time);
  };
  const drain = () => {
    for (let i = 0; frame && i < 10000; i++) step();
    assert.equal(frame, undefined);
  };
  const fades = () => Array.from(target.querySelectorAll("span[style]"));
  const check = expected => {
    const control = window.document.createElement("div");
    control.innerHTML = md.render(expected);
    assert.equal(target.innerHTML, control.innerHTML);
  };
  return { md, writer, target, step, drain, fades, check, ticking: () => !!frame };
}

test("a burst reveals one grapheme every 24 ms and each independent ease-out lasts 180 ms", async () => {
  assert.equal(typeof createRequire(import.meta.url)("markdown-it-docu-press/typewriter").createTypewriter, "function");
  const { writer, target, step, drain, fades, check, md } = setup();
  const text = "左到右，丝滑连续的文字浮现。";
  const done = writer.end(text);
  assert.equal(target.textContent, "");
  step(0);
  const first = fades()[0];
  assert.equal(first.textContent, "左");
  assert.equal(first.style.opacity, "0");
  step(23);
  assert.equal(fades().length, 1);
  step(1);
  assert.equal(fades().length, 2);
  assert.equal(fades()[0], first);
  assert.equal(fades()[1].style.opacity, "0");
  step(); step(); step(18);
  assert.ok(Math.abs(Number(first.style.opacity) - .6846) < .002);
  for (let i = 0; i < 4; i++) step(22);
  assert.ok(first.isConnected);
  step(2);
  assert.ok(!first.isConnected);
  assert.equal(target.querySelector("p").firstChild.nodeValue, "左");
  assert.ok(fades().length <= 8);
  drain();
  assert.equal(await done, md.render(text));
  assert.equal(fades().length, 0);
  check(text);
});

test("network bursts keep the same fading glyphs across Markdown sink updates and long frame gaps", async () => {
  const { writer, target, step, drain, fades, check } = setup();
  writer.push("甲乙");
  step();
  const first = fades()[0];
  writer.push("丙");
  writer.push("丁戊己庚辛");
  step();
  step();
  assert.equal(first, fades()[0]);
  assert.equal(target.querySelector("p").textContent, "甲乙丙");
  const opacity = fades().map(s => +s.style.opacity);
  assert.ok(opacity[0] > opacity[1] && opacity[1] > opacity[2]);
  step(3500);
  assert.equal(target.querySelector("p").textContent, "甲乙丙丁");
  const done = writer.end();
  drain();
  await done;
  check("甲乙丙丁戊己庚辛");
});

test("graphemes include family emoji, combining marks and a split surrogate pair", async () => {
  const { writer, step, fades, drain, check } = setup();
  writer.push("\ud83d");
  step();
  assert.equal(fades().length, 0);
  const text = "🚀e\u0301👩‍👩‍👦🇨🇳";
  const done = writer.end(text.slice(1));
  for (const expected of ["🚀", "e\u0301", "👩‍👩‍👦", "🇨🇳"]) {
    step();
    assert.equal(fades().at(-1).textContent, expected);
  }
  drain();
  await done;
  check(text);
});

test("visible text follows rendered order, skipping formatting and URLs; completed content remains stable", async () => {
  const { writer, step, target, fades, drain, check } = setup();
  const first = "## 标题\n\n**粗体**[链接](/path)`代码`\n\n";
  writer.push(first);
  let title;
  for (const expected of "标题粗体链接代码") {
    step();
    title ??= target.querySelector("h2");
    assert.equal(fades().at(-1).textContent, expected);
  }
  drain();
  const last = "后续内容";
  const done = writer.end(last);
  step();
  assert.equal(title, target.querySelector("h2"));
  assert.equal(title.querySelector("span"), null);
  assert.equal(fades()[0].textContent, "后");
  drain();
  await done;
  check(first + last);
});

test("a later combining mark joins the existing glyph with its original clock", async () => {
  const { writer, step, drain, fades, check } = setup();
  writer.push("e");
  step();
  const first = fades()[0];
  const done = writer.end("\u0301文");
  step();
  assert.equal(first, fades()[0]);
  assert.equal(first.textContent, "e\u0301");
  assert.ok(Number(first.style.opacity) > 0);
  assert.equal(fades()[1].textContent, "文");
  drain();
  await done;
  check("e\u0301文");
});

test("short incomplete Markdown delimiters are buffered rather than flashed on screen", async () => {
  const { writer, step, drain, fades, check } = setup();
  const src = "## 标题\n\n**重点** [站点](/docs)！";
  let painted = "";
  const seen = new Set();
  for (const c of src) {
    writer.push(c);
    step();
    for (const span of fades()) {
      if (!seen.has(span)) painted += span.textContent;
      seen.add(span);
    }
  }
  const done = writer.end();
  drain();
  await done;
  check(src);
  assert.doesNotMatch(painted, /[#*[\]()/]/);
  assert.match(painted, /标题重点/);
});

test("streaming blocks, references, tables and fenced text settle to canonical Markdown DOM", async () => {
  const { writer, step, drain, check, md, fades } = setup();
  const chunks = ["::: details 展开\n正文\n:::\n\n", "## 笔记\n\n", "- **one**\n- two\n\n",
    "a|b\n-|-\nx|y\n\n", "~~~ts\n<a>&b\n", "~~~\n\n", "看[doc]\n\n", "[doc]: /ok\n\n", "尾巴🙂"];
  for (const part of chunks) {
    writer.push(part);
    step();
    step();
    assert.ok(fades().length <= 8);
  }
  const done = writer.end();
  drain();
  assert.equal(await done, md.render(chunks.join("")));
  check(chunks.join(""));
});

test("finish, cancellation, reduced motion and error propagation stop scheduling frames", async () => {
  const a = setup();
  const text = "**abc**\n\n" + "中".repeat(750);
  const done = a.writer.end(text);
  a.step();
  assert.equal(a.writer.finish(), a.md.render(text));
  assert.equal(await done, a.md.render(text));
  a.check(text);
  assert.equal(a.ticking(), false);
  const b = setup();
  const aborted = b.writer.end(text);
  b.step();
  b.writer.dispose();
  assert.equal(await aborted, "");
  assert.equal(b.ticking(), false);
  assert.equal(b.fades().length, 0);
  assert.throws(() => b.writer.push("later"), /closed/);
  const c = setup({}, {}, true);
  const complete = c.writer.end(text);
  c.step();
  assert.equal(await complete, c.md.render(text));
  assert.equal(c.ticking(), false);
  c.check(text);
  const errors = [];
  const d = setup({ setup(parser) { parser.core.ruler.push("fail", () => { throw Error("bad rule"); }); } },
    { onError: err => errors.push(err.message) });
  const failed = d.writer.end("bad");
  d.step();
  await assert.rejects(failed, /bad rule/);
  assert.deepEqual(errors, ["bad rule"]);
  assert.equal(d.ticking(), false);
});
