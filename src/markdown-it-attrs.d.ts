import type { MarkdownIt } from "markdown-it";

// 上游仍将 markdown-it 的 CommonJS 命名空间当作实例类型。
export default function attrs(md: MarkdownIt, options: {
  allowedAttributes: (string | RegExp)[];
}): void;
