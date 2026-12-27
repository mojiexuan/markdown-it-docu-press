import { createDomSink } from "./dom.js";
import type { StreamUpdate } from "./stream.js";

const duration = 180;
const context = 96;

// CSS ease-out = cubic-bezier(0, 0, .58, 1). Sample once per millisecond.
// Only the few overlapping glyphs have inline opacity, never the whole block.
const opacity = Array.from({ length: duration }, (_, ms) => {
  if (!ms) return "0";
  let low = 0, high = 1;
  for (let i = 0; i < 13; i++) {
    const t = (low + high) / 2;
    if (t * t * (1.74 - .74 * t) < ms / duration) low = t;
    else high = t;
  }
  return (low * low * (3 - 2 * low)).toFixed(4);
});

interface Fade {
  node: Text;
  span: HTMLSpanElement;
  start: number;
}

interface Run {
  node: Text;
  text: string;
  mount?: (show: boolean) => void;
}

// Ignore serializer newlines between blocks, and never introduce HTML into
// non-text controls, embedded documents, or non-HTML namespaces.
function skip(node: Node) {
  return node.nodeType === 1 && ((node as Element).namespaceURI !== "http://www.w3.org/1999/xhtml"
    || /^(?:SCRIPT|STYLE|TEMPLATE|TEXTAREA|SELECT|TITLE|NOSCRIPT|IFRAME)$/.test(node.nodeName));
}

function size(node: Node, value = node.nodeValue): number {
  if (node.nodeType === 3 && value) {
    return value === "\n" && !/^(?:CODE|PRE)$/.test(node.parentNode?.nodeName ?? "") ? 0 : value.length;
  }
  if (skip(node)) return 0;
  let n = 0;
  for (let child = node.firstChild; child; child = child.nextSibling) n += size(child);
  return n;
}

function growth(changes: MutationRecord[]) {
  let delta = 0;
  for (const record of changes) {
    if (record.type === "characterData") {
      delta += size(record.target) - size(record.target, record.oldValue);
    } else {
      record.addedNodes.forEach(node => { delta += size(node); });
      record.removedNodes.forEach(node => { delta -= size(node); });
    }
  }
  return delta;
}

// A closing emphasis delimiter or URL may consume previously visible syntax.
// Anchor the cut to the old text, not to source offsets or HTML tag lengths.
function boundary(old: string, next: string, cut: number) {
  if (!old || next.slice(0, cut).endsWith(old)) return cut;
  const end = old.replace(/[*_~`[\]()\\]+$/, "");
  for (let i = 0; i < end.length; i++) {
    const suffix = end.slice(i);
    const pos = next.indexOf(suffix);
    if (pos >= 0) return pos + suffix.length;
  }
  return cut;
}

// Hold back future blocks instead of reserving space for empty headings,
// bullets or table rows. A marker is removed on first reveal or cancellation.
function hold(run: Run, target: Element) {
  let item: ChildNode = run.node;
  while (item.parentNode !== target && item.parentElement) {
    let prev = item.previousSibling;
    while (prev && prev.nodeType === 3 && prev.nodeValue === "\n") prev = prev.previousSibling;
    if (prev) break;
    item = item.parentElement;
  }
  if (item.nodeType !== 1) return;
  const marker = target.ownerDocument.createComment("");
  item.replaceWith(marker);
  run.mount = show => { if (show) marker.replaceWith(item); else marker.remove(); };
}

function insert(fade: Fade, previous?: Fade) {
  const anchor = previous?.node === fade.node ? previous.span : fade.node;
  anchor.after(fade.span);
}

function settle(fade: Fade) {
  fade.node.appendData(fade.span.textContent!);
  fade.span.remove();
}

export function createSurface(target: Element, observer: MutationObserver) {
  const apply = createDomSink(target);
  const active: Fade[] = [];
  let history = "";
  let pending: Run[] = [];
  let index = 0;
  let chars: Iterator<string> | undefined;
  let consumed = 0;
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  function* split(text: string) {
    if (!segmenter) yield* text;
    else for (const part of segmenter.segment(text)) yield part.segment;
  }

  function paint(now: number) {
    while (active.length && now - active[0]!.start >= duration) settle(active.shift()!);
    for (const fade of active) fade.span.style.opacity = opacity[Math.max(0, Math.floor(now - fade.start))]!;
    return active.length > 0;
  }

  function reveal(time: number) {
    while (index < pending.length) {
      const run = pending[index]!;
      if (!chars) {
        run.mount?.(true);
        consumed = 0;
        chars = split(run.text);
      }
      const char = chars.next();
      if (char.done) {
        chars = undefined;
        index++;
        continue;
      }
      const span = target.ownerDocument.createElement("span");
      consumed += char.value.length;
      span.style.opacity = "0";
      span.textContent = char.value;
      const fade = { node: run.node, span, start: time };
      insert(fade, active[active.length - 1]);
      active.push(fade);
      return true;
    }
    pending = [];
    index = 0;
    return false;
  }

  function update(event: StreamUpdate) {
    if (!event.patch.deleteCount && !event.patch.html && history) return;
    // Temporarily restore canonical text for the Markdown sink. No frame is
    // painted here. Reattach the same in-flight glyphs with their old clocks.
    for (const fade of active) settle(fade);
    const edit = event.blockPatch;
    const literal = edit && "text" in edit;
    if (!literal) observer.observe(target, { childList: true, characterData: true, characterDataOldValue: true, subtree: true });
    let delta: number;
    try {
      apply(event);
      delta = literal ? edit.text.length : growth(observer.takeRecords());
    } finally {
      observer.disconnect();
    }
    // Read only the changed tail plus a small overlap, even on a 100k reply.
    const runs: Run[] = [];
    let remaining = Math.max(0, delta) + context;
    function visit(node: Node) {
      if (skip(node)) return;
      if (node.nodeType === 3 && size(node)) {
        const text = (node as Text).data.slice(-remaining);
        runs.push({ node: node as Text, text });
        remaining -= text.length;
      }
      for (let child = node.lastChild; child && remaining; child = child.previousSibling) visit(child);
    }
    visit(target);
    runs.reverse();
    const next = runs.map(run => run.text).join("");
    let cut = boundary(history, next, Math.max(0, next.length - Math.max(0, delta)));
    // A combining mark, variation selector or ZWJ may arrive separately.
    // Join it to its existing glyph without starting a second animation.
    if (segmenter && cut && cut < next.length && next.charCodeAt(cut) > 127) {
      const part = segmenter.segment(next).containing(cut);
      if (part && part.index < cut) {
        let offset = 0;
        for (const run of runs) {
          if (part.index >= offset && part.index + part.segment.length <= offset + run.text.length) {
            const last = active[active.length - 1];
            if (last && last.span.textContent === next.slice(part.index, cut)) last.span.textContent = part.segment;
            cut = part.index + part.segment.length;
            break;
          }
          offset += run.text.length;
        }
      }
    }
    history = next.slice(-context);
    let begin = cut;
    let first = active.length;
    while (first > 0) {
      const char = active[first - 1]!.span.textContent!;
      if (!next.endsWith(char, begin)) break;
      begin -= char.length;
      first--;
    }
    active.splice(0, first);
    let pos = 0, fading = 0;
    for (const run of runs) {
      const end = pos + run.text.length;
      if (end > begin) {
        const offset = Math.max(0, begin - pos);
        const count = run.text.length - offset;
        run.node.deleteData(run.node.length - count, count);
        while (fading < active.length && begin < end) {
          const fade = active[fading]!;
          fade.node = run.node;
          insert(fade, active[fading - 1]);
          begin += fade.span.textContent!.length;
          fading++;
        }
        if (end > cut) {
          run.text = run.text.slice(Math.max(0, cut - pos));
          if (!run.node.length && pos >= cut) hold(run, target);
          pending.push(run);
        }
      }
      pos = end;
    }
  }

  function clear(finish: boolean) {
    observer.disconnect();
    for (const fade of active) settle(fade);
    active.length = 0;
    for (; index < pending.length; index++) {
      const run = pending[index]!;
      if (chars) {
        if (finish) run.node.appendData(run.text.slice(consumed));
        chars = undefined;
      } else {
        run.mount?.(finish);
        if (finish) run.node.appendData(run.text);
      }
    }
    pending = [];
    history = "";
    index = 0;
  }

  return { paint, reveal, update, clear, apply };
}
