import { test } from "node:test";
import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import { installInlineRanges } from "../dist/inline-ranges.js";

function inspect(source) {
  const md = new MarkdownIt({ linkify: true });
  const ranges = installInlineRanges(md);
  const tokens = md.parse(source, {});
  assert.equal(md.renderer.render(tokens, md.options, {}), new MarkdownIt({ linkify: true }).render(source));
  const block = tokens.find(token => token.type === "inline");
  return block.children.flatMap(token => {
    const range = ranges.get(token);
    if (!range) return [];
    return [{ ...range, type: token.type, raw: block.content.slice(range.from, range.to) }];
  });
}

test("nested emphasis consumes the original delimiter runs, including unmatched tildes", () => {
  const source = "🙂 \\* ***a*** __b _c___ ~~~d~~~ **a**";
  const spans = inspect(source);
  assert.deepEqual(spans.map(t => [t.type, t.raw]), [
    ["em_open", "*"], ["strong_open", "**"], ["strong_close", "**"], ["em_close", "*"],
    ["strong_open", "__"], ["em_open", "_"], ["em_close", "_"], ["strong_close", "__"],
    ["s_open", "~~"], ["s_close", "~~"], ["strong_open", "**"], ["strong_close", "**"],
  ]);
  assert.equal(spans[0].from, source.indexOf("***"));
  assert.equal(spans[9].to, source.lastIndexOf("~~~") + 2);
  assert.equal(spans.at(-1).to, source.length);
});

test("link labels retain nested markup and exact explicit, full, collapsed and shortcut closers", () => {
  const spans = inspect('[**x** [y] \\] `]`](a(b) "title") [x][id] [id][] [id]\n\n[id]: /url');
  assert.deepEqual(spans.map(t => t.raw), [
    "[", "**", "**", "`]`", '](a(b) "title")', "[", "][id]", "[", "][]", "[", "]",
  ]);
});

test("code and images preserve original spacing, label escapes and UTF-16 cursor offsets", () => {
  const image = '![**🙂** [x] \\]]( <a b.png> "title")';
  const source = "`` a ` b `` [" + image + "](note) ![x][id]\n\n[id]: /img";
  const spans = inspect(source);
  assert.deepEqual(spans.map(t => t.raw), ["`` a ` b ``", "[", image, "](note)", "![x][id]"]);
  assert.equal(spans[2].editAt, source.indexOf(">"));
  assert.equal(spans[4].editAt, source.indexOf("\n") - 1);
});

test("autolinks use angle brackets, bare links have zero-width delimiters at the raw boundaries", () => {
  const source = "<x@example.org> https://x.org/%E4%B8%AD &amp; user@xn--fsq.com  \n  //x.org/a";
  const spans = inspect(source);
  assert.deepEqual(spans.map(t => t.raw), ["<", ">", "", "", "", "", "", ""]);
  assert.deepEqual([0, 2, 4, 6].map(i => source.slice(spans[i].to, spans[i + 1].from)),
    ["x@example.org", "https://x.org/%E4%B8%AD", "user@xn--fsq.com", "//x.org/a"]);
});

test("custom math rules are observed once, skipping escaped and code literals", () => {
  const md = new MarkdownIt();
  let calls = 0;
  md.inline.ruler.after("escape", "math", (state, silent) => {
    if (silent || !state.src.startsWith("$x$", state.pos)) return false;
    calls++;
    state.push("math_inline", "math", 0).content = "x";
    state.pos += 3;
    return true;
  });
  const ranges = installInlineRanges(md);
  const source = "`$x$` \\$x$ $x$";
  const math = md.parseInline(source, {})[0].children.find(t => t.type === "math_inline");
  assert.equal(calls, 1);
  assert.deepEqual(ranges.get(math), { from: source.length - 3, to: source.length, editAt: source.length - 1 });
});
