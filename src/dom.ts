import type { BlockPatch } from "./stream-block.js";
import type { StreamUpdate } from "./stream.js";
export { mountCodeBlocks, type CodeControlOptions } from "./code-controls.js";

// Distinguish the renderer's original open state from a user toggle.
const initiallyOpen = new WeakSet<Element>();

function trim(parent: Element, keep: ChildNode | null) {
  while (parent.lastChild && parent.lastChild !== keep) parent.lastChild.remove();
}

// No HTML string diffing inside tags. Rows are complete, escaped native renderer
// output. Keep the delimiter newline after the last committed row as well.
function editBlock(node: ChildNode | null, edit: BlockPatch, template: HTMLTemplateElement) {
  if (node?.nodeType !== 1) return false;
  const block = node as Element;
  if ("text" in edit) {
    const parent = edit.kind === "paragraph" ? block.localName === "p" && block
      : block.localName === "pre" && block.firstElementChild;
    if (!parent || (edit.kind === "code" && (parent.localName !== "code" || parent.childElementCount))) return false;
    // Bound the amount of text a browser needs to reshape after each append.
    // Adjacent text nodes preserve the HTML and never split a surrogate pair.
    const last = parent.lastChild as Text | null;
    if (last?.nodeType === 3 && (last.length < 4096 || /^[\uDC00-\uDFFF]/.test(edit.text))) last.appendData(edit.text);
    else if (edit.text) parent.append(edit.text);
    return true;
  }
  if (edit.kind === "container") {
    let parent: Element | null = block;
    for (let i = 1; i <= edit.depth; i++) {
      if (i > 1) parent = parent.lastElementChild;
      if (!parent || (parent.localName !== "details" && parent.localName !== "aside")) return false;
    }
    const keep = parent.children[edit.retain];
    if (!keep || (edit.retain && keep.nextSibling?.nodeValue !== "\n")) return false;
    template.innerHTML = edit.html;
    merge(parent, edit.retain ? keep.nextSibling!.nextSibling : keep.nextSibling, template.content, true);
    template.content.replaceChildren();
    return true;
  }
  const body = edit.kind === "table"
    ? block.localName === "table" && block.lastElementChild
    : (block.localName === "ul" || block.localName === "ol") && block;
  if (!body || (edit.kind === "table" && body.localName !== "tbody")) return false;
  const keep = edit.retain ? body.children[edit.retain - 1]?.nextSibling : body.firstChild;
  if (!keep || keep.nodeValue !== "\n") return false;
  template.innerHTML = edit.rows;
  trim(body, keep);
  body.appendChild(template.content);
  return true;
}

function sameShell(old: Element, fresh: Element) {
  if (old.localName !== fresh.localName || old.namespaceURI !== "http://www.w3.org/1999/xhtml"
    || old.namespaceURI !== fresh.namespaceURI) return false;
  // Only descend through ordinary Markdown structure. A custom element, raw
  // HTML control or script with changed content must be replaced as a unit.
  if (!/^(?:details|summary|aside|div|p|pre|code|span|ul|ol|li|table|thead|tbody|tr|th|td|h[1-6]|blockquote|em|strong|s|a)$/.test(old.localName)) return false;
  const details = old.localName === "details";
  if (details && initiallyOpen.has(old) !== fresh.hasAttribute("open")) return false;
  let count = 0;
  for (let i = 0; i < fresh.attributes.length; i++) {
    const attr = fresh.attributes[i]!;
    if (details && attr.name === "open") continue;
    if (old.getAttribute(attr.name) !== attr.value) return false;
    count++;
  }
  return old.attributes.length === count + Number(details && old.hasAttribute("open"));
}

// On a fallback, update matching siblings in place. In particular a late
// reference may change a link without resetting earlier open details or focus.
function merge(parent: Element, current: ChildNode | null, next: Node, prune: boolean, depth = 0) {
  let last: ChildNode | null = null;
  for (let child = next.firstChild; child;) {
    if (!current) {
      last = next.lastChild;
      while (child) {
        const sibling: ChildNode | null = child.nextSibling;
        parent.appendChild(child);
        child = sibling;
      }
      return last;
    }
    const sibling: ChildNode | null = child.nextSibling;
    const following = current.nextSibling;
    last = current;
    if (current.nodeType === 3 && child.nodeType === 3) {
      const text = current as Text;
      const value = child.nodeValue!;
      if (value !== text.data) {
        if (value.startsWith(text.data)) text.appendData(value.slice(text.length));
        else text.data = value;
      }
    } else if (current.nodeName === "DETAILS" || !current.isEqualNode(child)
      || (current.nodeType === 1 && (current as Element).firstElementChild
        && (current as Element).querySelector("details"))) {
      if (depth < 64 && current.nodeType === 1 && child.nodeType === 1
        && sameShell(current as Element, child as Element)) {
        merge(current as Element, current.firstChild, child, true, depth + 1);
      } else {
        parent.replaceChild(child, current);
        last = child;
      }
    }
    current = following;
    child = sibling;
  }
  if (prune && current) trim(parent, current.previousSibling);
  return last;
}

/**
 * Use one sink per stream. This sink owns the target's children and expects
 * every event in order. Use trusted renderers or sanitize plugin output first.
 */
export function createDomSink(target: Element): (update: StreamUpdate) => void {
  const template = target.ownerDocument.createElement("template");
  let boundary: ChildNode | null = null;
  let stable = 0;
  let length = 0;
  let initialized = false;

  function write(text: string, prune: boolean) {
    const first = boundary ? boundary.nextSibling : target.firstChild;
    if (!text) {
      if (prune) trim(target, boundary);
      return boundary;
    }
    template.innerHTML = text;
    const fragment = template.content;
    if (/<details[\s>]/i.test(text)) {
      fragment.querySelectorAll("details[open]").forEach(el => initiallyOpen.add(el));
    }
    // isEqualNode does not compare the contents of nested HTML templates.
    if (first && /<template[\s>]/i.test(text)) {
      trim(target, boundary);
      const last = fragment.lastChild;
      target.appendChild(fragment);
      return last;
    }
    if (first) {
      const last = merge(target, first, fragment, prune) ?? boundary;
      // Equal nodes are left in the inert fragment during comparison.
      fragment.replaceChildren();
      return last;
    }
    const last = fragment.lastChild;
    target.appendChild(fragment);
    return last;
  }

  return ({ html, patch, stableLength, blockPatch, done }) => {
    const reset = !initialized || patch.start + patch.deleteCount !== length
      || (boundary && boundary.parentNode !== target);
    if (reset) {
      target.replaceChildren();
      stable = 0;
      boundary = null;
    } else if (!patch.deleteCount && !patch.html && (stableLength === stable || stableLength === length)) {
      if (stableLength === length) boundary = target.lastChild;
      stable = stableLength;
      return;
    } else if (blockPatch && patch.start === stable && (stableLength === stable || done)
      && editBlock(boundary ? boundary.nextSibling : target.firstChild, blockPatch, template)) {
      if (done) boundary = target.lastChild;
      length = html.length;
      stable = stableLength;
      return;
    } else if (patch.start === length && stableLength >= length) {
      stable = length;
      boundary = target.lastChild;
    } else if (patch.start < stable || stableLength < stable) {
      stable = 0;
      boundary = null;
    }

    const suffix = stable === patch.start ? patch.html : html.slice(stable);
    const cut = stableLength - stable;
    if (cut) boundary = write(suffix.slice(0, cut), false);
    write(suffix.slice(cut), true);
    length = html.length;
    stable = stableLength;
    initialized = true;
  };
}
