import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import createMarkdown, { createMarkdown as create } from "markdown-it-docu-press";
import { parseYaml } from "markdown-it-docu-press/frontmatter";

test("ESM and CommonJS work without DOM globals or a template engine", () => {
  assert.equal(createMarkdown, create);
  const require = createRequire(import.meta.url);
  const cjs = require("markdown-it-docu-press");
  assert.equal(cjs.createMarkdown().render("**hello**"), "<p><strong>hello</strong></p>\n");
  for (const entry of ["dom", "chart", "apidoc", "frontmatter"]) {
    assert.ok(Object.keys(require("markdown-it-docu-press/" + entry)).length);
  }
  assert.equal(create().renderInline("*hello*"), "<em>hello</em>");
});

test("raw HTML and unsafe links stay inert, including in container titles", () => {
  const md = create();
  const result = md.render("::: tip <img onerror=x>\n<script>x()</script>\n\n[x](javascript:alert(1))\n:::");
  assert.doesNotMatch(result, /<script|<img|href=/);
  assert.match(result, /&lt;img onerror=x&gt;/);
  assert.match(result, /&lt;script&gt;/);
  assert.match(md.render("::: constructor\nx\n:::"), /^<p>/);
  assert.throws(() => create({ components: { "invalid name": () => "" } }), TypeError);
});

test("component injection supports nested Markdown, fences, references and env", () => {
  const md = create({
    components: {
      demo({ name, title, closed, tokens, html, escapeHtml, env }) {
        assert.equal(name, "demo");
        assert.equal(title, "some <title>");
        assert.equal(closed, true);
        assert.ok(tokens.some(t => t.type === "dp_component"));
        return `<section id="${env.id}"><header>${escapeHtml(title)}</header>${html}</section>`;
      },
    },
  });
  const source = [
    ":::: demo some <title>", "::: details Inside", "[x][ref]", ":::",
    "~~~", "::::", "~~~", "::::", "", "[ref]: /url",
  ].join("\n");
  const env = { id: "custom" };
  const tokens = md.parse(source, env);
  const html = md.renderTokens(tokens, env);
  assert.equal(html, md.render(source, { id: "custom" }));
  assert.match(html, /^<section id="custom"><header>some &lt;title&gt;<\/header><details/);
  assert.match(html, /<a href="\/url">x<\/a>/);
  assert.match(html, /<pre><code>::::\n<\/code><\/pre>/);
  assert.equal(tokens[0].type, "dp_component");
  assert.deepEqual(tokens[0].map, [0, 8]);
});

test("renderTokens supplies a fresh default environment to renderer rules", () => {
  const md = create({ setup(parser) {
    parser.renderer.rules.text = (_tokens, _index, _options, env) => {
      env.count = (env.count ?? 0) + 1;
      return String(env.count);
    };
  } });
  const tokens = md.parse("text");
  assert.equal(md.renderTokens(tokens), md.render("text"));
  assert.equal(md.renderTokens(tokens), "<p>1</p>\n");
  assert.equal(md.renderTokens(tokens, { count: 2 }), "<p>3</p>\n");
});

test("instances have independent built-ins, options and renderers", () => {
  const custom = create({
    components: { tip: ({ closed }) => closed ? "ready" : "pending" },
    markdown: { breaks: true },
  });
  assert.equal(custom.render(":::tip\nx"), "pending\n");
  assert.equal(custom.render(":::tip\nx\n:::"), "ready\n");
  assert.match(custom.render("a\nb"), /<br>/);
  assert.match(create().render(":::tip\nx\n:::"), /data-type="tip"/);
  assert.match(create({ defaultComponents: false }).render(":::tip\nx\n:::"), /^<p>/);
});

test("document-wide plugins can see headings nested inside components", () => {
  const md = create({
    setup(parser) {
      parser.core.ruler.push("headings", ({ tokens }) => {
        for (const token of tokens) {
          if (token.type === "heading_open") token.attrSet("id", "nested");
        }
      });
    },
  });
  assert.match(md.render("::: tip\n## nested\n:::"), /<h2 id="nested">/);
});

test("class maps are additive, escaped, and apply inside components and inline tokens", () => {
  const md = create({
    classes: { h2: "big", a: 'link "quote"', code: "mono", p: "body", pre: "block" },
  });
  const html = md.render("## Heading\n\n::: tip\n[x](https://example.org)\n:::\n\n~~~js\nx\n~~~\n\n    code");
  assert.match(html, /<h2 class="big">/);
  assert.match(html, /<p class="body"><a href="https:\/\/example.org" class="link &quot;quote&quot;">/);
  assert.match(html, /<pre class="block"><code class="mono language-js">/);
  assert.match(html, /<pre class="block"><code class="mono">/);
  assert.equal(md.renderInline("`ok`"), '<code class="mono">ok</code>');
});

test("list items can contain components and fenced literal closers", () => {
  const html = create().render([
    "::: tip", "- ~~~", "  :::", "  ~~~", "- ::: details", "  body", "  :::", ":::", "", "after",
  ].join("\n"));
  assert.match(html, /<pre><code>:::\n<\/code><\/pre>/);
  assert.match(html, /<details[\s\S]*body[\s\S]*<\/details>/);
  assert.match(html, /<\/aside>\n<p>after<\/p>\n$/);
});

test("table rows stop at their own component's closing marker", () => {
  const md = create();
  for (const body of ["", "1|2\n"]) {
    const source = ":::: tip\n::: details\nA|B\n-|-\n" + body + ":::\n::::\nafter";
    const [parent] = md.parse(source);
    assert.equal(parent.meta.closed, true);
    assert.equal(parent.children[0].meta.closed, true);
    assert.match(md.render(source), /<\/table>\n<\/details>\n<\/aside>\n<p>after<\/p>\n$/);
  }
  // A marker inside a nested block quote still belongs to the quoted table.
  const nested = md.render("::: tip\n> A|B\n> -|-\n> :::\n:::\nafter");
  assert.match(nested, /<td>:::<\/td>/);
  assert.match(nested, /<\/blockquote>\n<\/aside>\n<p>after<\/p>/);
  const list = md.render("- ::: tip\n  A|B\n  -|-\n  1|2\n  :::\n  after");
  assert.match(list, /<\/table>\n<\/aside>\nafter/);
});

test("custom fences receive raw code, language, metadata and the escape helper", () => {
  const md = create({
    fences: {
      card({ language, code, meta, escapeHtml }) {
        assert.equal(language, "card");
        assert.equal(meta, "title here");
        return `<figure>${escapeHtml(code)}</figure>`;
      },
    },
  });
  assert.equal(md.render("~~~card title here\n<x>\n~~~"), "<figure>&lt;x&gt;\n</figure>\n");
  assert.match(md.render("~~~constructor\n<x>\n~~~"), /<pre><code class="language-constructor">&lt;x&gt;/);
});

test("optional YAML only reads closed leading mappings", () => {
  assert.deepEqual(parseYaml("\uFEFF---\r\ntitle: 文档\r\n---\r\n# Intro"),
    { data: { title: "文档" }, content: "# Intro" });
  assert.deepEqual(parseYaml("---\ntitle: x\n..."), { data: { title: "x" }, content: "" });
  for (const content of ["---\ntitle: x", "# x\n---\na: b\n---", "----\nx\n----"]) {
    assert.deepEqual(parseYaml(content), { data: {}, content });
  }
  assert.throws(() => parseYaml("---\n- a\n---"), TypeError);
});

test("YAML maps retain raw body offsets and reject non-record objects", () => {
  for (const header of ["", "# title", "null", "~"]) {
    assert.deepEqual(parseYaml("---\n" + header + "\n---\nbody"), { data: {}, content: "body" });
  }
  assert.deepEqual(parseYaml("\uFEFF---\rtitle: A\rn: 2\r---\rbody\rline"),
    { data: { title: "A", n: 2 }, content: "body\rline" });
  for (const header of ["!!timestamp 2024-01-01", "!!set {a, b}", "!!omap [foo: bar]", "!!binary YQ=="]) {
    assert.throws(() => parseYaml("---\n" + header + "\n---"), TypeError);
  }
});
