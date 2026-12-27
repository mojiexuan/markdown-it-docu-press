import type { Env, MarkdownIt, Token } from "markdown-it";
import type { BlockCursor } from "./stream-block.js";
import { splitAt } from "./stream-boundary.js";

interface Checkpoint {
  depth: number;
  retain: number;
  offset: number;
  budget: number | undefined;
  head: string;
  prefix: string;
  footer: string;
}

function open(token: Token | undefined, level: number): token is Token {
  return token?.type === "dp_component" && token.level === level && token.meta?.closed === false;
}

// Look for a stable boundary on the rightmost path of open, built-in containers.
// Do not descend through a quote or list; its block indentation would be lost.
function checkpoint(md: MarkdownIt, source: string, tokens: Token[], env: Env,
  html: string, base?: Checkpoint): Checkpoint | undefined {
  const level = base?.depth ?? 0;
  const path: Token[] = [];
  // Short nested components usually close on the next push. Keep those in
  // their parent's mutable suffix to avoid invalidating the whole path.
  if (!base || (tokens.length === 1 && source.length - base.head.length >= 256)) {
    let last = tokens[tokens.length - 1];
    while (open(last, level + path.length)) {
      path.push(last);
      const children = last.children!;
      last = children[children.length - 1];
    }
  }
  for (let n = path.length; n >= 0 && level + n > 0; n--) {
    const depth = level + n;
    const body = n ? path[n - 1]!.children! : tokens;
    const [cut, index] = splitAt(source, body, depth);
    // An unfinished table may have used the document's missing-cell budget.
    // Wait until it is stable before transferring that budget to the next cut.
    if (!cut || (env.tableCellBudget !== undefined && source.indexOf("|", cut) !== -1)) continue;
    let head = "", footer = "";
    for (let i = 0; i < n; i++) {
      const token = path[i]!;
      // Reproduce only the nesting and marker widths. Titles are already in
      // the saved HTML and could otherwise become a new table header.
      head += token.markup + token.info + "\n";
      footer = (token.info === "details" ? "</details>\n" : "</aside>\n") + footer;
    }
    const rest = md.renderer.render(body.slice(index), md.options, env) + footer;
    if (!html.endsWith(rest)) return;
    let retain = n ? 0 : base!.retain;
    for (let i = 0; i < index; i++) {
      const token = body[i]!;
      if (token.level === depth && token.nesting !== -1 && token.map) retain++;
    }
    return {
      depth, retain, budget: env.tableCellBudget,
      offset: cut + (base ? base.offset - base.head.length : 0),
      head: (base?.head ?? "") + head,
      prefix: (base?.prefix ?? "") + html.slice(0, html.length - rest.length),
      footer: footer + (base?.footer ?? ""),
    };
  }
}

/** Cache strings and offsets only. No parser state or token tree survives a push. */
export function resumeContainer(md: MarkdownIt, source: string, tokens: Token[], env: Env,
  html: string): BlockCursor | undefined {
  if (tokens.length !== 1 || !open(tokens[0], 0) || env.references) return;
  const initial = checkpoint(md, source, tokens, env, html);
  if (!initial) return;
  let saved = initial;
  let attempted = 0;
  return {
    get attempted() { return attempted; },
    advance(next) {
      const { head, offset, depth, budget, prefix, footer, retain } = saved;
      const fragment = head + next.slice(offset);
      attempted = fragment.length;
      const local: Env = budget === undefined ? {} : { tableCellBudget: budget };
      let body = md.parse(fragment, local);
      if (local.references) return;
      let closed = false;
      for (let i = 0; i < depth; i++) {
        const parent = body[0];
        // A sibling after a closing marker requires the owning parser again.
        // A bare closing marker (even a partial opener) leaves the built-in
        // wrappers unchanged. Do not commit it while the path is closed.
        if (body.length !== 1 || parent?.type !== "dp_component") return;
        if (parent.meta?.closed) closed = true;
        body = parent.children!;
      }
      const suffix = md.renderer.render(body, md.options, local);
      if (!closed) saved = checkpoint(md, fragment, body, local, suffix, saved) ?? saved;
      return {
        html: prefix + suffix + footer,
        parsedLength: attempted,
        edit: { kind: "container", depth, retain, html: suffix },
      };
    },
  };
}
