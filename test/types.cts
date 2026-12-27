import exporting = require("markdown-it-docu-press/export");
import dp = require("markdown-it-docu-press");
import full = require("markdown-it-docu-press/full");
import history = require("markdown-it-docu-press/history");
import charts = require("markdown-it-docu-press/chart");
import editor = require("markdown-it-docu-press/editor");
import api = require("markdown-it-docu-press/apidoc");
import dom = require("markdown-it-docu-press/dom");
import "markdown-it-docu-press/code-controls.js";
import typewriter = require("markdown-it-docu-press/typewriter");
import yaml = require("markdown-it-docu-press/frontmatter");
import "markdown-it-docu-press/theme.css";
const engine: dp.MarkdownEngine = dp.createMarkdown({
  setup: md => md.use(charts.chartPlugin, { render: (_, { source, escapeHtml }) => escapeHtml(source) }),
});
const unmount: () => void = dom.mountCodeBlocks(document.body, { copy: "Copy" });
unmount();
engine.createStream({ onUpdate: event => event.patch.start }).push("test");
full.createFullMarkdown().then(async renderer => {
  const { content, outline } = await renderer.renderPage("## Hello", {
    transformTokens(tokens) {
      const first: dp.Token | undefined = tokens[0];
      first?.attrSet("title", "Hello");
    },
  });
  content.toUpperCase();
  outline.toUpperCase();
});
history.createHistoryRenderer(engine).render([], 0, 0);
const documentData: yaml.FrontMatter = yaml.parseYaml("# Title");
const preview: editor.WritingResult = editor.renderWriting(documentData.content, {
  setup: parser => parser.use(api.apiDocPlugin),
});
engine.createStream({ onUpdate: dom.createDomSink(document.body) }).end(preview.headings[0]?.text);
const options: typewriter.TypewriterOptions = { onUpdate: (event: dp.StreamUpdate) => event.done };
const writer: typewriter.Typewriter = typewriter.createTypewriter(engine, document.body, options);
writer.push("hello");
writer.end().then(html => html.toUpperCase());
writer.dispose();
// @ts-expect-error an optional final delta must be text
writer.end(42);

const exportsApi: exporting.Exporter = exporting.createExporter({ engine });
const previewFile: Promise<Uint8Array> = exportsApi.parse("hello").toPNG();
void previewFile;
