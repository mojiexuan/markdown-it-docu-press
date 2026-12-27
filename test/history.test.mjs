import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createMarkdown } from "markdown-it-docu-press";
import { createHistoryRenderer } from "markdown-it-docu-press/history";

test("history is a standalone ESM and CommonJS entry using the supplied engine", () => {
  const cjs = createRequire(import.meta.url)("markdown-it-docu-press/history");
  const md = createMarkdown({ classes: { strong: "emphasis" } });
  const messages = [{ id: "msg1", source: "**Hi**" }, { id: "msg2", source: "<b>text</b>" }];
  for (const create of [createHistoryRenderer, cjs.createHistoryRenderer]) {
    assert.deepEqual(create(md).render(messages, 0, 2), [
      { id: "msg1", html: '<p><strong class="emphasis">Hi</strong></p>\n' },
      { id: "msg2", html: "<p>&lt;b&gt;text&lt;/b&gt;</p>\n" },
    ]);
  }
});

test("history visits only [start, end) and reuses overlapping messages by ID", () => {
  const calls = [];
  const history = createHistoryRenderer({ render(text) { calls.push(text); return text; } });
  const reads = [];
  const messages = new Proxy(new Array(1_000_000), {
    get(target, key) {
      if (key === "length") return target.length;
      const id = Number(key);
      assert.ok(id >= 999_997 && id < target.length, "read outside requested windows");
      reads.push(id);
      return { id, source: String(id) };
    },
  });
  const first = history.render(messages, 999_997, 999_999);
  const next = history.render(messages, 999_998, 1_000_000);
  assert.deepEqual(reads, [999_997, 999_998, 999_998, 999_999]);
  assert.deepEqual(calls, ["999997", "999998", "999999"]);
  assert.equal(first[1], next[0]);
  const back = history.render(messages, 999_997, 999_999);
  assert.notEqual(first[0], back[0]);
  assert.equal(first[1], back[1]);
  assert.deepEqual(calls, ["999997", "999998", "999999", "999997"]);
});

test("reordering preserves identity, in-place edits invalidate one row and empty windows evict", () => {
  let calls = 0;
  const history = createHistoryRenderer({ render(text) { calls++; return text; } });
  const rows = [{ id: 1, source: "A" }, { id: "1", source: "B" }, { id: "__proto__", source: "" }];
  const original = history.render(rows, 0, rows.length);
  rows.reverse();
  rows[1].source = "edited";
  const edited = history.render(rows, 0, 3);
  assert.equal(calls, 4);
  assert.equal(edited[0], original[2]);
  assert.deepEqual(edited[1], { id: "1", html: "edited" });
  assert.equal(edited[2], original[0]);
  assert.throws(() => { edited[0].html = "changed"; }, TypeError);
  assert.deepEqual(history.render(rows, 3, 3), []);
  history.render(rows, 0, 1);
  history.clear();
  history.render(rows, 0, 1);
  assert.equal(calls, 6);
});

test("invalid ranges, missing rows and duplicate IDs fail before rendering", () => {
  let calls = 0;
  const history = createHistoryRenderer({ render(text) { calls++; return text; } });
  const row = { id: 1, source: "A" };
  for (const [start, end] of [[-1, 1], [1, 0], [0, 2], [0.5, 1], [0, NaN], [0, Infinity], ["0", 1]]) {
    assert.throws(() => history.render([row], start, end), RangeError);
  }
  for (const bad of [undefined, null, {}, { id: NaN, source: "" }, { id: {}, source: "" }, { id: 1, source: 3 }]) {
    assert.throws(() => history.render([row, bad], 0, 2), TypeError);
  }
  assert.throws(() => history.render([row, { ...row, source: "B" }], 0, 2), /Duplicate/);
  assert.equal(calls, 0);
  assert.deepEqual(history.render([row, row], 1, 2), [{ id: 1, html: "A" }]);
});

test("failed renders preserve the last successful window and discard partial results", () => {
  const calls = [];
  const history = createHistoryRenderer({
    render(text) {
      calls.push(text);
      if (text === "bad") throw new Error("render failed");
      return text;
    },
  });
  const rows = ["A", "B", "bad"].map((source, id) => ({ id, source }));
  const [first] = history.render(rows, 0, 1);
  assert.throws(() => history.render(rows, 1, 3), /render failed/);
  assert.equal(history.render(rows, 0, 2)[0], first);
  assert.deepEqual(calls, ["A", "B", "bad", "B"]);
  assert.throws(() => createHistoryRenderer({ render: () => null }).render(rows, 0, 1), TypeError);
});
