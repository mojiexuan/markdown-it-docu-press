import { parse } from "yaml";

export interface FrontMatter {
  data: Record<string, unknown>;
  content: string;
}

/** Split a leading YAML document. Until the closing delimiter arrives, keep the input intact. */
export function parseYaml(source: string): FrontMatter {
  const opening = /^\uFEFF?---[ \t]*(?:\r\n?|\n)/.exec(source);
  if (opening) {
    const end = /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/gm;
    end.lastIndex = opening[0].length;
    const closing = end.exec(source);
    if (closing) {
      const header = source.slice(opening[0].length, closing.index).replace(/\r\n?/g, "\n");
      const data: unknown = parse(header, { maxAliasCount: 50 }) ?? {};
      if (typeof data !== "object" || Object.getPrototypeOf(data) !== Object.prototype) {
        throw new TypeError("YAML front matter must be a mapping");
      }
      return { data: data as FrontMatter["data"], content: source.slice(end.lastIndex) };
    }
  }
  return { data: {}, content: source };
}
