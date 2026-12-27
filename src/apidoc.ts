import type { MarkdownIt } from "markdown-it";
import { registerDirective, type DirectiveContext, type DirectiveOptions } from "./directive.js";

export type { DirectiveContext } from "./directive.js";

const methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD", "CONNECT", "TRACE", "ALL"] as const;
const groups = ["header", "param", "body", "success", "error"] as const;

export interface ApiField {
  name: string;
  type: string;
  value: string;
  required: boolean;
  description: string;
}

export interface ApiExample {
  language: string;
  code: string;
}

export interface ApiDoc {
  name?: string;
  method: (typeof methods)[number];
  path?: string;
  description?: string;
  version?: string;
  header: ApiField[];
  param: ApiField[];
  body: ApiField[];
  success: ApiField[];
  error: ApiField[];
  successExample?: ApiExample;
  errorExample?: ApiExample;
}

export interface ApiDocPluginOptions extends DirectiveOptions {
  /** Language of the surrounding API labels. User content is left unchanged. */
  language?: string;
  /** Return trusted markup inside <code>. An empty result uses escaped text. */
  highlight?: (code: string, language: string) => string;
  /** Replace the entire API block. All input fields contain raw, unescaped text. */
  render?: (data: ApiDoc, context: DirectiveContext) => string;
}

function parseField(value: string): ApiField | undefined {
  const match = /^\{([^}]+)\}\s*\[([^\]]+)\]\s*(.*)$/.exec(value);
  if (!match) return;
  const [name, ...rest] = match[2]!.split("=");
  const description = match[3]!;
  return {
    name: name!.trim(),
    type: match[1]!.trim(),
    value: rest.join("=").trim(),
    required: description.includes("<required>"),
    description: description.replace("<required>", "").trim(),
  };
}

function parseApiDoc(source: string): ApiDoc {
  const data: ApiDoc = { method: "ALL", header: [], param: [], body: [], success: [], error: [] };
  let example: "successExample" | "errorExample" | undefined;
  let language = "text";
  let lines: string[] = [];
  function finishExample() {
    if (example) {
      data[example] = { language, code: lines.join("\n") };
      example = undefined;
      lines = [];
    }
  }

  for (const line of source.split("\n")) {
    const directive = /^@api([A-Za-z]+)(?:\s+(.+))?$/.exec(line.trim());
    if (!directive) {
      if (example) lines.push(line);
      continue;
    }
    finishExample();
    const key = directive[1]!.toLowerCase();
    const value = directive[2] ?? "";
    switch (key) {
      case "name":
      case "description":
      case "path":
      case "version":
        data[key] = value;
        break;
      case "method": {
        const upper = value.toUpperCase();
        data.method = methods.find(method => method === upper) ?? "ALL";
        break;
      }
      case "successexample":
      case "errorexample":
        example = key === "successexample" ? "successExample" : "errorExample";
        language = /^\{([^}]+)\}/.exec(value)?.[1]?.trim() || "text";
        break;
      default: {
        const group = groups.find(group => group === key);
        if (group) {
          const field = parseField(value);
          if (field) data[group].push(field);
        }
      }
    }
  }
  finishExample();
  return data;
}

function renderApiDoc(
  data: ApiDoc,
  { className, escapeHtml: escape }: DirectiveContext,
  highlight: ApiDocPluginOptions["highlight"],
  language?: string,
): string {
  const en = /^en\b/i.test(language ?? "");
  function table(title: string, fields: ApiField[]) {
    if (!fields.length) return "";
    const rows = fields.map(field => {
      const name = field.value ? `${field.name}=${field.value}` : field.name;
      return `<tr><td>${escape(name)}</td><td>${escape(field.type)}</td>`
        + (field.required ? '<td class="yes">' + (en ? "Yes" : "是") + "</td>" : '<td class="no">' + (en ? "No" : "否") + "</td>")
        + `<td>${escape(field.description)}</td></tr>`;
    });
    return `<div class="apidoc-tab">${title}</div><table class="apidoc-table-content">`
      + (en ? "<thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Description</th></tr></thead>"
        : "<thead><tr><th>参数名称</th><th>数据类型</th><th>是否必填</th><th>参数说明</th></tr></thead>")
      + `<tbody>${rows.join("")}</tbody></table>`;
  }

  function sample(title: string, example?: ApiExample) {
    if (!example) return "";
    const { language, code } = example;
    const html = highlight?.(code, language) || escape(code);
    return `<div class="apidoc-tab">${title}</div>`
      + `<pre class="hljs"><code class="language-${escape(language)}">${html}</code></pre>`;
  }

  const method = data.method.toLowerCase();
  const version = data.version ? `<sup class="apidoc-version">${escape(data.version)}</sup>` : "";
  return [
    `<section class="${escape(className)} apidoc-${method}">`,
    data.name ? `<h4 class="apidoc-name">${escape(data.name)}${version}</h4>` : "",
    '<div class="apidoc-api">',
    `<div class="apidoc-api-method apidoc-api-method-${method}">${data.method}</div>`,
    data.path ? `<div class="apidoc-api-path apidoc-api-path-${method}">${escape(data.path)}</div>` : "",
    "</div>",
    data.description ? `<div class="apidoc-tab">${en ? "Description" : "接口描述"}</div><div class="apidoc-description">${escape(data.description)}</div>` : "",
    table(en ? "Headers" : "请求头", data.header),
    table(en ? "Parameters" : "请求参数", data.param),
    table(en ? "Request body" : "请求体", data.body),
    table(en ? "Success" : "响应成功", data.success),
    sample(en ? "Success example" : "响应成功示例", data.successExample),
    table(en ? "Error" : "响应失败", data.error),
    sample(en ? "Error example" : "响应失败示例", data.errorExample),
    "</section>",
  ].join("");
}

export function apiDocPlugin(md: MarkdownIt, options: ApiDocPluginOptions = {}): void {
  registerDirective(md, "apidoc", "api", options, context => {
    const data = parseApiDoc(context.source);
    return options.render?.(data, context) ?? renderApiDoc(data, context, options.highlight, options.language);
  });
}
