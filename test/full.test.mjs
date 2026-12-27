import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, test } from "node:test";
import { JSDOM } from "jsdom";
import { createFullMarkdown } from "markdown-it-docu-press/full";

let md;
before(async () => {
  md = await createFullMarkdown();
});

test("full mode escapes raw HTML by default and keeps Markdown defaults independent per instance", async () => {
  const trusted = await createFullMarkdown({ markdown: { html: true } });
  const source = '*[HTML]: Markup\n\nHTML <kbd>Enter</kbd>\nhttps://example.org\nuser@example.org\n"Hello" (c)';
  const html = await trusted.render(source);
  assert.match(html, /<abbr title="Markup">HTML<\/abbr> <kbd>Enter<\/kbd><br \/>/);
  assert.match(html, /href="https:\/\/example\.org"/);
  assert.match(html, /user@example\.org<br \/>\s*“Hello” ©/);
  assert.doesNotMatch(html, /mailto:/);
  assert.match(await md.render(source), /&lt;kbd&gt;Enter&lt;\/kbd&gt;/);
  assert.equal(md.renderInline("<em>x</em>"), "&lt;em&gt;x&lt;/em&gt;");
  assert.equal(trusted.renderInline("<em>x</em>"), "<em>x</em>");
});

test("inline extensions work synchronously without a paragraph wrapper", () => {
  const html = md.renderInline("H~2~O 19^th^ ++new++ ==mark== :tada: :100: !!hidden!! {中国:zhōng|guó} $x^2$");
  assert.match(html, /^H<sub>2<\/sub>O 19<sup>th<\/sup> <ins>new<\/ins> <mark>mark<\/mark> 🎉 💯/);
  assert.match(html, /class="spoiler"/);
  assert.match(html, /<ruby\b.*<rt>zhōng<\/rt>/);
  assert.match(html, /class="katex"/);
});

test("full mode renders lists, notes, math, diagrams and both image size syntaxes", async () => {
  const body = JSDOM.fragment(await md.render([
    "Term", ": Definition", "", "- [x] Task", "", "Footnote[^n]", "", "[^n]: Note",
    "", "$$", "x^2", "$$", "", "@startuml", "A -> B : hello", "@enduml",
    "", '![Logo =100x150](/logo.png "Title")', "", "![Image|120x80](/image.png)",
  ].join("\n")));
  assert.equal(body.querySelector("dl dt").textContent, "Term");
  assert.ok(body.querySelector('input[type="checkbox"]:checked'));
  assert.ok(body.querySelector('.footnote-backref[href="#fnref1"]'));
  assert.ok(body.querySelector(".katex-display .katex"));
  assert.ok(body.querySelector('img[src*="plantuml.com/plantuml/svg/"]'));
  assert.equal(body.querySelector("figure figcaption").textContent, "Title");
  assert.ok(body.querySelector('img[loading="lazy"][width="100"][height="150"]'));
  assert.ok(body.querySelector('img[loading="lazy"][width="120"][height="80"]'));
});

test("DocuPress containers preserve nested Markdown, translated alerts and escaped titles", async () => {
  const source = ["info", "tip", "warning", "danger"].map(name =>
    `::: ${name}\n*inside*\n:::`,
  ).join("\n\n");
  const html = await md.render(source + "\n\n:::: details More <info>\n::: tip\n> [!warning]\n> Read this\n:::\n::::");
  const body = JSDOM.fragment(html);
  for (const name of ["info", "tip", "warning", "danger"]) {
    assert.equal(body.querySelector(`.custom-container.custom-container-${name} em`).textContent, "inside");
  }
  assert.match(html, /<summary class="custom-container-title">More &lt;info&gt;<\/summary>/);
  assert.equal(body.querySelector("details .custom-container-tip .markdown-alert-title").textContent, "警告");
});

test("body menus and the outline use actual heading IDs, including nested and duplicate headings", async () => {
  const { content, outline } = await md.renderPage([
    "[toc]", "", "## Intro {#start .lead onclick=x}", "", "### 用法", "", "::: tip",
    "## 用法", ":::", "", "### More {#start}", "", '$<toc{"level":[3]}>', "", "[toc]",
  ].join("\n"));
  const body = JSDOM.fragment(content);
  const slug = encodeURIComponent("用法");
  const ids = ["start", slug, slug + "-1", "start-1"];
  const links = node => Array.from(node.querySelectorAll(".article-outline-link"), a => a.getAttribute("href").slice(1));
  assert.ok(body.querySelector("h2.lead"));
  assert.doesNotMatch(content, /onclick=/);
  assert.deepEqual(Array.from(body.querySelectorAll("h2, h3"), h => h.id), ids);
  assert.deepEqual(Array.from(body.querySelectorAll(".header-anchor"), a => a.getAttribute("href")), ids.map(id => "#" + id));
  assert.deepEqual(links(JSDOM.fragment(outline)), ids);
  assert.deepEqual(Array.from(body.querySelectorAll("nav"), links), [ids, [slug, "start-1"], ids]);
});

test("concurrent pages and later renders keep separate headings, menus and outlines", async () => {
  const page = title => md.renderPage(`[toc]\n\n::: details\n## ${title}\n\n~~~ts\nconst n = 1\n~~~\n:::`);
  const [first, second] = await Promise.all([page("Alpha"), page("Beta")]);
  for (const [result, id] of [[first, "alpha"], [second, "beta"], [await page("Alpha"), "alpha"]]) {
    const links = html => Array.from(html.matchAll(/href="#([^"]+)"/g), m => m[1]);
    assert.deepEqual(links(result.content), [id, id]);
    assert.deepEqual(links(result.outline), [id]);
  }
  const empty = await md.renderPage("[toc]");
  assert.doesNotMatch(empty.content + empty.outline, /href=/);
});

test("transformTokens can edit nested links and fences before highlighting for just one render", async () => {
  const source = "::: tip\n[Guide](guide.md)\n\n~~~text\noriginal\n~~~\n:::";
  const { content } = await md.renderPage(source, {
    transformTokens(tokens) {
      function visit(token) {
        if (token.type === "link_open") token.attrSet("href", "guide.html");
        if (token.type === "fence") token.content = "changed\n";
        token.children?.forEach(visit);
      }
      tokens.forEach(visit);
    },
  });
  assert.match(content, /href="guide\.html"/);
  assert.equal(JSDOM.fragment(content).querySelector("pre.shiki code").textContent.trim(), "changed");
  const untouched = await md.render(source);
  assert.match(untouched, /href="guide\.md"/);
  assert.match(untouched, /original/);
});

test("Shiki preserves line metadata and annotations inside doubly nested containers", async () => {
  const body = JSDOM.fragment(await md.render([
    ":::: info", "::: details", "~~~js{2}", "let n = 0", "n = 1",
    "n = 2 // [!code --]", "n = 3 // [!code ++]", "n = 4 // [!code focus]",
    "n = 5 // [!code error]", "n = 6 // [!code warning]", "~~~", ":::", "::::",
    "", "~~~unknown-language", "<img>", "~~~",
  ].join("\n")));
  const code = body.querySelector(".custom-container-info details pre.shiki.min-dark.min-light code");
  assert.deepEqual(Array.from(code.querySelectorAll(".line"), line => line.className), [
    "line", "line highlighted", "line diff remove", "line diff add", "line focused",
    "line highlighted error", "line highlighted warning",
  ]);
  assert.doesNotMatch(code.textContent, /!code/);
  assert.equal(body.querySelectorAll("pre code")[1].textContent.trim(), "<img>");
});

test("API docs render required fields and highlight success and error examples", async () => {
  const body = JSDOM.fragment(await md.render([
    "@apiStart", "@apiMethod get", "@apiPath /users/{id}", "@apiParam {number} [id] <required> User ID",
    "@apiSuccessExample {json}", '{"name":"Ada"}', "@apiErrorExample {json}", '{"error":"missing"}', "@apiEnd",
  ].join("\n")));
  const api = body.querySelector("section.apidoc.apidoc-get");
  assert.equal(api.querySelector(".apidoc-api-path").textContent, "/users/{id}");
  assert.equal(api.querySelector(".apidoc-table-content td.yes").textContent, "是");
  const examples = api.querySelectorAll("pre.hljs code.language-json");
  assert.deepEqual(Array.from(examples, node => node.textContent), ['{"name":"Ada"}', '{"error":"missing"}']);
  for (const example of examples) assert.ok(example.querySelector(".hljs-attr"));
});

test("ESM and CommonJS render both ECharts SVG layouts with the v5 palette and custom colors", async () => {
  const cjs = createRequire(import.meta.url)("markdown-it-docu-press/full");
  const chart = (colors = "") => [
    "@chartStart", `{ ${colors} series: [{ type: 'pie', data: [{name:'Search',value:4}, {name:'Direct',value:1}] }] }`,
    "@chartEnd",
  ].join("\n");
  for (const engine of [md, await cjs.createFullMarkdown()]) {
    const body = JSDOM.fragment(await engine.render(chart()));
    for (const layout of ["chart-pc", "chart-mobile"]) {
      const svg = body.querySelector(`.chart-group .${layout} svg`);
      assert.match(svg.textContent, /Search/);
      assert.ok(svg.querySelector('path[fill="#5470c6"]'));
      assert.ok(svg.querySelector('path[fill="#91cc75"]'));
    }
    assert.match(await engine.render(chart("color: ['#123456'],")), /#123456/);
  }
});
