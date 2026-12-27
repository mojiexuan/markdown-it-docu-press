import assert from "node:assert/strict";
import test from "node:test";
import MarkdownIt from "markdown-it";
import { apiDocPlugin } from "markdown-it-docu-press/apidoc";
import { chartPlugin } from "markdown-it-docu-press/chart";

const api = `@apiStart
@apiName Get <user>
@apiVersion v1
@apiMethod get
@apiPath /users?x=1&y=2
@apiDescription <script>bad</script>
@apiParam {number} [id=1] <required> <ID>
@apiHeader {string} [Token=a=b] label [extra]
@apiBody {string} [username] User name
@apiSuccess {string} [name] Name
@apiError {number} [code] Code
@apiSuccessExample {json}
{"key": "<value>"}
@apiErrorExample
<error>
@apiEnd`;

test("API docs escape metadata, field descriptions, class names and both examples", () => {
  const md = new MarkdownIt().use(apiDocPlugin, { className: 'card" test="x' });
  const html = md.render(api);
  assert.match(html, /class="card&quot; test=&quot;x apidoc-get"/);
  assert.match(html, /Get &lt;user&gt;/);
  assert.match(html, /\/users\?x=1&amp;y=2/);
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(html, /<td>id=1<\/td><td>number<\/td><td class="yes">是<\/td><td>&lt;ID&gt;<\/td>/);
  assert.match(html, /Token=a=b/);
  assert.match(html, /label \[extra\]/);
  assert.match(html, /language-json">.*&lt;value&gt;/);
  assert.match(html, /language-text">&lt;error&gt;/);
  assert.equal(html.match(/<table/g)?.length, 5);
});

test("API docs allow custom highlighting or replacement of the complete block", () => {
  const highlighted = new MarkdownIt().use(apiDocPlugin, {
    highlight: (_, language) => language === "json" ? "<b>JSON</b>" : "",
  }).render(api);
  assert.match(highlighted, /<b>JSON<\/b>/);
  assert.match(highlighted, /&lt;error&gt;/);

  let captured;
  const md = new MarkdownIt().use(apiDocPlugin, {
    render(data, { escapeHtml }) {
      captured = data;
      return `<aside>${escapeHtml(data.name)}</aside>`;
    },
  });
  assert.equal(md.render(api), "<aside>Get &lt;user&gt;</aside>\n");
  assert.equal(captured.method, "GET");
  assert.equal(captured.header[0].value, "a=b");
  assert.deepEqual(captured.successExample, { language: "json", code: '{"key": "<value>"}' });
});

test("directives are scoped to Markdown blocks and have exclusive end line maps", () => {
  const md = new MarkdownIt().use(apiDocPlugin);
  const src = "before\n@apiStart\n@apiName Example\n@apiEnd\nafter";
  const tokens = md.parse(src, {});
  assert.deepEqual(tokens.filter(t => t.type === "apidoc").map(t => t.map), [[1, 4]]);
  assert.match(md.render(src), /<\/section>\n<p>after<\/p>/);
  assert.doesNotMatch(md.render("```\n" + api + "\n```"), /<section/);
  assert.match(md.render("> @apiStart\n> @apiName Title\n> @apiEnd"), /<h4 class="apidoc-name">Title<\/h4>/);
  assert.match(md.render("- @apiStart\n  <unsafe>\n\nend"), /&lt;unsafe&gt;[\s\S]*<\/ul>\n<p>end<\/p>/);
});

test("partial directives are single escaped blocks and skip all callbacks until closed", () => {
  let calls = 0;
  const options = { render() { calls++; return "ok"; }, onError() { calls++; } };
  const md = new MarkdownIt().use(apiDocPlugin, options).use(chartPlugin, options);
  for (const name of ["api", "chart"]) {
    const src = `@${name}Start\n\n{title:'<img>'}\n@${name}En`;
    assert.equal(md.parse(src, {}).length, 1);
    assert.match(md.render(src), /^<pre><code>[^<]+&lt;img&gt;/);
  }
  assert.equal(calls, 0);
  md.render(api);
  md.render("@chartStart\n{}\n@chartEnd");
  assert.equal(calls, 2);
});

test("chart rendering receives parsed JSON5 and can escape user labels", () => {
  assert.throws(() => new MarkdownIt().use(chartPlugin), /render function/);
  const md = new MarkdownIt().use(chartPlugin, {
    className: "sales",
    render(config, { escapeHtml, env }) {
      return `<svg><title>${escapeHtml(env.label + config.title)}</title></svg>`;
    },
  });
  const html = md.render("@chartStart\n{title: '<Market>',}\n@chartEnd", { label: "Q2 " });
  assert.equal(html, '<div class="sales"><svg><title>Q2 &lt;Market&gt;</title></svg></div>\n');
});

test("bad data and failed chart renderers degrade to escaped source without losing the next block", () => {
  const errors = [];
  let calls = 0;
  const md = new MarkdownIt().use(chartPlugin, {
    render() { calls++; throw new Error("render failed"); },
    onError(error, { source }) { errors.push([source, error]); },
  });
  const sources = ["{title: '<img>'", "null", "[]", "{series: [{constructor: {}}]}", "{}"];
  for (const source of sources) {
    const html = md.render(`@chartStart\n${source}\n@chartEnd\n\nnext`);
    assert.match(html, /^<pre><code>@chartStart\n[^<]+@chartEnd<\/code><\/pre>\n<p>next<\/p>/);
  }
  assert.equal(calls, 1);
  assert.deepEqual(errors.map(([source]) => source), sources);
  assert.match(errors.at(-1)[1].message, /render failed/);
});
