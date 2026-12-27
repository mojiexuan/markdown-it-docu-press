import type { MarkdownIt } from "markdown-it";
import JSON5 from "json5";
import { registerDirective, type DirectiveContext, type DirectiveOptions } from "./directive.js";

export type { DirectiveContext } from "./directive.js";

export interface ChartPluginOptions extends DirectiveOptions {
  /** Return trusted HTML or SVG for the inside of the chart container. */
  render: (options: Record<string, unknown>, context: DirectiveContext) => string;
}

/** Parse a JSON5 chart definition without importing a charting library. */
export function chartPlugin(md: MarkdownIt, options: ChartPluginOptions): void {
  if (typeof options?.render !== "function") {
    throw new TypeError("chartPlugin requires a render function");
  }
  registerDirective(md, "chart", "chart", options, context => {
    const { source, className, escapeHtml } = context;
    const config: unknown = JSON5.parse(source, (key: string, value: unknown) => {
      // Callers may deep-merge chart options into their own settings.
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new SyntaxError(`Unsupported chart key: ${key}`);
      }
      return value;
    });
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new TypeError("Expected a JSON5 object for the chart options");
    }
    const html = options.render(config as Record<string, unknown>, context);
    return `<div class="${escapeHtml(className)}">${html}</div>`;
  });
}
