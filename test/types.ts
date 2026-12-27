import { createExporter, type ExportDocument } from "markdown-it-docu-press/export";
import { createMarkdown, type Component, type StreamUpdate, type Token } from "markdown-it-docu-press";
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { createDomSink, mountCodeBlocks, type CodeControlOptions } from "markdown-it-docu-press/dom";
import "markdown-it-docu-press/code-controls.js";
import { createTypewriter, type Typewriter, type TypewriterOptions } from "markdown-it-docu-press/typewriter";
import "markdown-it-docu-press/theme.css";
import { createHistoryRenderer, type RenderedMessage } from "markdown-it-docu-press/history";
import { apiDocPlugin } from "markdown-it-docu-press/apidoc";
import { chartPlugin } from "markdown-it-docu-press/chart";
import { parseYaml } from "markdown-it-docu-press/frontmatter";
import { renderDocument, renderWriting, type WritingResult } from "markdown-it-docu-press/editor";

const note: Component = ({ title, escapeHtml, html }) => escapeHtml(title) + html;
const md = createMarkdown({
  components: { note },
  classes: { h2: "heading", a: "link" },
  fences: { formula: ({ code, escapeHtml }) => escapeHtml(code) },
  setup(parser) {
    parser.use(apiDocPlugin, { render: (doc, ctx) => ctx.escapeHtml(doc.path ?? "") });
    parser.use(chartPlugin, {
      render: (options, ctx) => ctx.escapeHtml(String(options.title)),
    });
  },
});
const tokens: Token[] = md.parse("text");

const labels: CodeControlOptions = { copy: "Copy", copied: "Copied", failed: "Retry", group: "Examples" };
const unmount: () => void = mountCodeBlocks(document, labels);
unmount();
const full = await createFullMarkdown({ markdown: { html: true }, codeBlocks: true, language: "en" });
const page: Promise<{ content: string; outline: string }> = full.renderPage("## Intro", {
  transformTokens(tokens) {
    const heading: Token | undefined = tokens.find(token => token.type === "heading_open");
    heading?.attrSet("title", "Intro");
  },
});
const html: Promise<string> = full.render("**Hello**");
page.then(({ content, outline }) => content + outline);
html.then(markup => markup.toUpperCase());
full.renderInline("==Hello==").toUpperCase();
// @ts-expect-error full block rendering is asynchronous
full.render("hello").toUpperCase();
// @ts-expect-error full rendering requires a Markdown string
full.renderPage(123);

const history = createHistoryRenderer(md);
const rows: readonly RenderedMessage[] = history.render([{ id: "a", source: "ok" }], 0, 1);
rows[0]?.html.toUpperCase();
// @ts-expect-error message IDs must be stable primitives
history.render([{ id: {}, source: "ok" }], 0, 1);
md.renderTokens(tokens);
const update = createDomSink(document.body);
md.createStream({ deferHighlight: true, deferPlugins: true, onUpdate(event: StreamUpdate) {
  const edit: import("markdown-it-docu-press").BlockPatch | undefined = event.blockPatch;
  if (edit && "text" in edit) edit.text.toUpperCase();
  else edit?.retain.toFixed();
  if (edit?.kind === "container") edit.depth.toFixed();
  update(event);
} }).end("hello");
const fadeOptions: TypewriterOptions = {
  onUpdate(event) {
    const update: StreamUpdate = event;
    update.stableLength.toFixed();
  },
};
const writer: Typewriter = createTypewriter(md, document.body, fadeOptions);
writer.push("hello");
const completed: Promise<string> = writer.end("!");
completed.then(html => html.toUpperCase());
writer.dispose();
createTypewriter(md, document.body).finish().toUpperCase();
// @ts-expect-error each writer needs a mounted element, not a selector
createTypewriter(md, "#target");
// @ts-expect-error the typewriter consumes decoded text
writer.push(new Uint8Array(1));
// @ts-expect-error end returns a promise while the final fade is pending
writer.end().toUpperCase();
const preview: WritingResult = renderWriting("# Hello", { components: { note } });
renderDocument(preview.headings.map(heading => heading.text).join("\n"));
for (const mark of preview.marks) {
  if (mark.kind === "heading") mark.level.toFixed();
  // @ts-expect-error only some marks have opening delimiters
  mark.openEnd.toFixed();
}

// @ts-expect-error arbitrary tags should not quietly pass type checking
createMarkdown({ classes: { hading: "typo" } });
// @ts-expect-error components return markup, not a promise
createMarkdown({ components: { note: async () => "x" } });
// @ts-expect-error a chart renderer is required
createMarkdown({ setup: parser => parser.use(chartPlugin) });
// @ts-expect-error never assume the shape of unvalidated YAML
parseYaml("text").data.title.toUpperCase();
// @ts-expect-error input deltas are decoded strings
md.createStream().push(1);

const noteExport: ExportDocument = createExporter({
  engine: full, page: { margin: 16 }, adapter: { renderPDF: async (markup, options) =>
    new TextEncoder().encode(markup + options.page.height) },
}).parse("Hello");
const output: Promise<Uint8Array> = noteExport.toDOCX();
createExporter({ engine: md }).parse("Hello").toHTML().then(markup => markup.toUpperCase());
void output;
