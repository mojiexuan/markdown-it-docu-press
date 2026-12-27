import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

function checkChunks(chunks) {
  const md = createMarkdown();
  let source = "";
  let previous = "";
  const stream = md.createStream({
    onUpdate({ html, patch }) {
      const { start, deleteCount, html: insert } = patch;
      assert.ok(Number.isInteger(start) && start >= 0 && start <= previous.length);
      assert.ok(Number.isInteger(deleteCount) && deleteCount >= 0);
      assert.ok(start + deleteCount <= previous.length);
      assert.equal(typeof insert, "string");
      const patched =
        previous.slice(0, start) + insert + previous.slice(start + deleteCount);
      assert.equal(patched, html, `Invalid patch for ${JSON.stringify(source)}`);
      previous = html;
    },
  });

  for (const chunk of chunks) {
    source += chunk;
    stream.push(chunk);
    stream.flush();
    assert.equal(previous, md.render(source), `Prefix ${JSON.stringify(source)}`);
  }
  stream.end();
  assert.equal(previous, md.render(source));
}

const cases = [
  ["a table is followed immediately by a component closer", [
    "::: tip\nA|B\n-|-\n", "1|2\n:", "::\n", "next\n\n", "more",
  ]],
  ["a wide space is not a Markdown blank line", ["x\n\u3000\n#", "a"]],
  ["a heading-like line turns into a table", ["# a|b\n-", "-|--\n"]],
  ["an open paragraph becomes a setext heading", [
    "Intro\n\n", "A **bold", " title**\n", "=", "==\n", "\nBody",
  ]],
  ["a tight list becomes loose and gains a nested list", [
    "- first\n- second", "\n\n", "  more text\n", "  - child\n",
    "  - sibling\n\n", "- third\n", "\nAfter",
  ]],
  ["a block quote gains lazy continuation lines and a nested quote", [
    "> quoted\n", "continued\n", ">\n", "> > nested\n", "> tail\n", "\nOutside",
  ]],
  ["a late reference definition changes an earlier paragraph", [
    "[Read][docs]\n\n", "Middle\n\n", "Another block\n\n",
    "[docs]", ": /guide", '\n  "Guide"', "\n\n[docs]",
  ]],
  ["an early definition applies to later links and wins over duplicates", [
    "[ref]: /first\n\n", "Intro\n\n", "[ref]: /second\n\n", "[link]", "[REF]",
  ]],
  ["CRLF and UTF-16 surrogate pairs cross chunk boundaries", [
    "标题\r", "\n\r", "\n\ud83d", "\ude80 **中", "文**\r", "\n下一行",
  ]],
  ["a paragraph becomes a table with escaped pipes", [
    "| Name | Value |\n", "| :---", " | ---: |\n", "| a \\", "| b | 2", " |\n\nEnd",
  ]],
  ["a fence contains blank lines and a shorter fence", [
    "```", "`js\n", "if (a < b) {\n\n", "```\n", "}\n``", "``", "\n\nDone",
  ]],
  ["a tip container spans multiple blocks", [
    "::", ": tip Title\n", "First\n\n", "- item\n", "- next\n\n", "::", ":\n", "\nAfter",
  ]],
];

for (const [name, chunks] of cases) {
  test(`stream matches full rendering when ${name}`, () => checkChunks(chunks));
}

test("stream matches full rendering across mixed blocks at seeded offsets", () => {
  const source = cases.map(([, chunks]) => chunks.join("")).join("\n\n");
  let seed = 0x5eed;
  const chunks = [];
  for (let offset = 0; offset < source.length;) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const size = 1 + (seed % 17);
    chunks.push(source.slice(offset, offset + size));
    offset += size;
  }
  checkChunks(chunks);
});
