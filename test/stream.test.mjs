import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdown } from "markdown-it-docu-press";

test("fences can defer expensive work until complete and stay cached", () => {
  let calls = 0;
  const md = createMarkdown({ fences: {
    json({ closed, code }) {
      if (!closed) return "pending";
      calls++;
      return String(JSON.parse(code).answer);
    },
  } });
  const stream = md.createStream({ debounceMs: 0 });
  for (const part of ["~~~json", "\n{", "\n\n", '"answer": 42}', "\n~~"]) {
    stream.push(part);
    assert.equal(stream.html, "pending\n");
  }
  stream.push("~\n\n");
  assert.equal(stream.end("ok"), "42\n<p>ok</p>\n");
  assert.equal(calls, 1);
});

test("trailing debounce coalesces deltas, a deadline bounds continuous input", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = [];
  const stream = createMarkdown().createStream({
    debounceMs: 30, maxWaitMs: 70, onUpdate: event => events.push(event),
  });
  stream.push("a");
  t.mock.timers.tick(15);
  stream.push("b");
  t.mock.timers.tick(29);
  assert.equal(events.length, 0);
  t.mock.timers.tick(1);
  assert.equal(events[0].html, "<p>ab</p>\n");
  for (const chunk of ["c", "d", "e"]) {
    stream.push(chunk);
    t.mock.timers.tick(20);
  }
  stream.push("f");
  t.mock.timers.tick(9);
  assert.equal(events.length, 1);
  t.mock.timers.tick(1);
  assert.equal(events[1].html, "<p>abcdef</p>\n");
  stream.push("g");
  assert.equal(stream.end("h"), "<p>abcdefgh</p>\n");
  assert.equal(stream.html, stream.flush());
  assert.equal(stream.end(), stream.html);
  t.mock.timers.tick(200);
  assert.deepEqual(events.map(e => e.done), [false, false, true]);
  assert.throws(() => stream.push("!"), /closed/);
});

test("dispose cancels queued work, empty end delivers one completion", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const md = createMarkdown();
  let calls = 0;
  const stream = md.createStream({ onUpdate: () => calls++ });
  stream.push("aborted");
  stream.dispose();
  t.mock.timers.tick(500);
  assert.equal(stream.end(), "");
  assert.equal(calls, 0);
  md.createStream({ onUpdate({ html, done }) {
    assert.equal(html, "");
    assert.ok(done);
    calls++;
  } }).end();
  assert.equal(calls, 1);
  assert.throws(() => md.createStream({ debounceMs: -1 }), RangeError);
  assert.throws(() => md.createStream({ maxWaitMs: NaN }), RangeError);
});

test("a scheduled component error can be handled and the pending text retried", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const errors = [];
  const md = createMarkdown({ components: { notice: ({ closed }) => {
    if (!closed) throw new Error("not ready");
    return "ready";
  } } });
  const stream = md.createStream({ onError: e => errors.push(e.message) });
  stream.push("::: notice\n");
  t.mock.timers.tick(40);
  assert.deepEqual(errors, ["not ready"]);
  assert.throws(() => stream.flush(), /not ready/);
  assert.equal(stream.end(":::"), "ready\n");
});

test("only the mutable tail is parsed, even after a table", () => {
  const events = [];
  let calls = 0;
  const md = createMarkdown({ components: { metric: ({ html }) => {
    calls++;
    return html;
  } } });
  const stream = md.createStream({ debounceMs: 0, onUpdate: e => events.push(e) });
  stream.push("::: metric\n" + "x".repeat(12000) + "\n:::\n\n");
  stream.push("| a | b |\n| - | - |\n| 1 | 2 |\n\n");
  stream.push("last");
  stream.push("!");
  assert.equal(calls, 1);
  assert.equal(events[2].parsedLength, 4);
  assert.equal(events[3].parsedLength, 5);
  assert.ok(events[3].patch.start > 12000);
  assert.equal(events[3].patch.html, "<p>last!</p>\n");
  stream.end();
  assert.equal(events[4].parsedLength, 0);
  assert.equal(events[4].patch.deleteCount, 0);
});

test("retrying a failed component does not charge table cells twice", () => {
  const md = createMarkdown({ components: { stat: ({ env, closed }) => {
    if (!closed) throw new Error("pending");
    return String(env.tableCellBudget);
  } } });
  const source = "a|b\n-|-\ncell\n\n::: stat\n";
  const stream = md.createStream({ debounceMs: 0 });
  assert.throws(() => stream.push(source), /pending/);
  assert.throws(() => stream.flush(), /pending/);
  assert.equal(stream.html, "");
  assert.equal(stream.end(":::"), md.render(source + ":::"));
});

test("global plugins use whole-document rendering by default; independent streams never share state", () => {
  const md = createMarkdown({ setup(parser) {
    parser.core.ruler.push("count", ({ tokens, env }) => { env.count = tokens.length; });
    parser.renderer.rules.paragraph_open = (_tokens, _index, _options, env) => `<p data-count="${env.count}">`;
  } });
  const a = md.createStream({ debounceMs: 0 });
  const b = md.createStream({ debounceMs: 0 });
  a.push("one\n\n");
  b.push("b");
  assert.equal(a.end("two"), md.render("one\n\ntwo"));
  assert.equal(b.end(), md.render("b"));
});

test("pending markup can be invalidated by a later reference definition", () => {
  const md = createMarkdown();
  const updates = [];
  const stream = md.createStream({ debounceMs: 0, onUpdate: event => updates.push(event) });
  stream.push("see [site]\n\n");
  stream.push("following\n\n");
  stream.end("[site]: https://example.org");
  assert.ok(updates[1].patch.start > 0);
  assert.equal(updates[2].patch.start, 0);
  assert.match(updates[2].html, /<a href="https:\/\/example.org">site<\/a>/);
});
