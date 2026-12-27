// 未提供类型声明的扩展复用核心的 MarkdownIt 类型。
type MarkdownPlugin = (md: import("markdown-it").MarkdownIt) => void;

declare module "markdown-it-ins" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-mark" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-sub" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-sup" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-footnote" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-deflist" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-abbr" { const plugin: MarkdownPlugin; export default plugin; }
declare module "markdown-it-emoji" { export const full: MarkdownPlugin; }

// toc-done-right 的声明仍使用旧版 markdown-it/lib 类型路径。
declare module "markdown-it/lib" {
  namespace MarkdownIt {
    type PluginWithOptions<T> = (md: import("markdown-it").MarkdownIt, options?: T) => void;
  }
  export default MarkdownIt;
}
