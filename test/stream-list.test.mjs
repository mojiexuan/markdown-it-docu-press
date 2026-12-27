import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

const lead = "示例".repeat(150);

function checkList(chunks) {
  const md = createMarkdown({
    classes: { ul: "tasks", ol: "steps", li: "row", strong: "accent" },
    markdown: { breaks: true, typographer: true, linkify: true },
  });
  let source = "", previous = "";
  const costs = [];
  const stream = md.createStream({
    debounceMs: 0,
    onUpdate({ html, patch, blockPatch, parsedLength, done }) {
      if (blockPatch?.kind === "list") {
        const { retain, rows } = blockPatch;
        const prefix = previous.split(/(?=<li[ >])/).slice(0, retain + 1).join("");
        assert.equal(prefix + rows + previous.slice(previous.lastIndexOf("</")), html);
      }
      previous = previous.slice(0, patch.start) + patch.html + previous.slice(patch.start + patch.deleteCount);
      assert.equal(previous, html);
      assert.equal(html, md.render(source), JSON.stringify(source));
      if (!done) costs.push(parsedLength);
    },
  });
  for (const delta of chunks) {
    source += delta;
    stream.push(delta);
  }
  stream.end();
  return costs;
}

test("a growing tight list only reparses the last row and the added rows", () => {
  const rows = Array.from({ length: 48 }, (_, i) => `- 第 ${i + 1} 项任务 **重点** 和说明\n`);
  const costs = checkList([rows.slice(0, 20).join(""), ...rows.slice(20)]);
  assert.equal(costs.at(-1), rows.at(-2).length + rows.at(-1).length);
  assert.ok(costs.reduce((sum, n) => sum + n) <= rows.join("").length * 3);
});

test("list updates preserve initial numbering, split markers, CRLF and inline formatting", () => {
  checkList([`8. ${lead}\r\n9. second\r`, "\n1", "0", ".", " ", "text **bo", "ld**\r\n11. next\n12. last"]);
  checkList([`+ ${lead}\n+ two\n`, "+", " ", "see example.org", "\n+ next\n+ done"]);
  checkList([`* ${lead}\n* two`, "\n* three\n", "* 四\ud83d", "\ude80"]);
});

test("a list can become loose, nested or end at another block after fast appends", () => {
  for (const rest of [
    ["\n\n", "  continuation\n", "- fourth"],
    ["\n  - nested\n", "  - child"],
    ["\n- [text][id]", "\n\n[id]: /url"],
    ["\n- ", "-", " -", "\nend"],
    ["\n- ## title", "\n- next"],
    ["\n+ changed", "\n> quote"],
    ["\n\nA|B\n-|-\n", "1|2"],
  ]) checkList([`- ${lead}\n- two`, "\n- three", ...rest]);
});
