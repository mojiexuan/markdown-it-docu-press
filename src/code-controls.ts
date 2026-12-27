export interface CodeControlOptions {
  copy?: string;
  copied?: string;
  failed?: string;
  group?: string;
}

async function copyText(button: HTMLButtonElement, code: HTMLElement) {
  const doc = button.ownerDocument;
  const text = (code.textContent ?? "").replace(/\r?\n$/, "");
  const clipboard = doc.defaultView?.navigator.clipboard;
  try {
    if (clipboard?.writeText) {
      await clipboard.writeText(text);
      return true;
    }
  } catch { /* Local files and embedded previews can block clipboard access. */ }

  // A rejected clipboard request may resolve after the controls were disposed.
  if (!button.parentNode) return false;
  const focused = doc.activeElement as HTMLElement | null;
  const field = doc.createElement("textarea");
  field.readOnly = true;
  field.value = text;
  field.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;";
  doc.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return doc.activeElement === field && doc.execCommand("copy");
  } finally {
    field.remove();
    focused?.focus?.({ preventScroll: true });
  }
}

let serial = 0;

/** Enhance an already rendered document or fragment. Call the returned disposer before unmount. */
export function mountCodeBlocks(root: Document | HTMLElement, options: CodeControlOptions = {}): () => void {
  const doc = root.ownerDocument ?? (root as Document);
  const lang = "lang" in root ? root.closest("[lang]")?.getAttribute("lang") : doc.documentElement.lang;
  const zh = /^zh\b/i.test(lang || "zh");
  const copy = options.copy ?? (zh ? "复制代码" : "Copy code");
  const success = options.copied ?? (zh ? "已复制" : "Copied");
  const failure = options.failed ?? (zh ? "复制失败" : "Copy failed");
  const cleanup: (() => void)[] = [];

  for (const group of Array.from(root.querySelectorAll<HTMLElement>(".dp-code-group"))) {
    if (group.querySelector(":scope > .dp-code-tabs")) continue;
    const panels = Array.from(group.querySelectorAll<HTMLElement>(":scope > .dp-code"));
    if (panels.length < 2) continue;
    const bar = doc.createElement("div");
    bar.className = "dp-code-tabs";
    bar.setAttribute("role", "tablist");
    bar.setAttribute("aria-label", group.dataset.title || options.group || (zh ? "代码示例" : "Code examples"));
    const tabs = panels.map((panel, index) => {
      const tab = doc.createElement("button");
      tab.type = "button";
      tab.setAttribute("role", "tab");
      let id: string;
      do { id = "dp-code-" + ++serial; } while (doc.getElementById(id) || doc.getElementById(id + "-tab"));
      panel.id = id;
      tab.id = panel.id + "-tab";
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      const icon = panel.querySelector(":scope > .dp-code-name > .dp-code-icon");
      if (icon) tab.append(icon.cloneNode(true));
      tab.append(panel.dataset.tab || String(index + 1));
      bar.append(tab);
      return tab;
    });
    function select(index: number) {
      tabs.forEach((tab, i) => {
        tab.setAttribute("aria-selected", String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
        panels[i]!.hidden = i !== index;
      });
    }
    tabs.forEach((tab, i) => {
      tab.onclick = () => select(i);
      tab.onkeydown = event => {
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
          : event.key === "ArrowRight" ? (i + 1) % tabs.length
          : event.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
        if (next === -1) return;
        event.preventDefault();
        select(next);
        tabs[next]!.focus();
      };
    });
    select(0);
    group.prepend(bar);
    cleanup.push(() => {
      bar.remove();
      for (const panel of panels) {
        panel.hidden = false;
        panel.removeAttribute("role");
        panel.removeAttribute("aria-labelledby");
        panel.removeAttribute("id");
      }
    });
  }

  for (const body of Array.from(root.querySelectorAll<HTMLElement>(".dp-code > .dp-code-body"))) {
    const code = body.querySelector<HTMLElement>(":scope > pre > code");
    if (!code || body.querySelector(":scope > .dp-code-copy")) continue;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "dp-code-copy";
    button.title = copy;
    button.setAttribute("aria-label", copy);
    const feedback = doc.createElement("span");
    feedback.className = "dp-code-feedback";
    feedback.setAttribute("role", "status");
    body.append(button, feedback);
    let timer: ReturnType<typeof setTimeout> | undefined;
    button.onclick = async () => {
      if (button.hasAttribute("aria-busy")) return;
      button.setAttribute("aria-busy", "true");
      const copied = await copyText(button, code).catch(() => false);
      if (!button.parentNode) return;
      button.removeAttribute("aria-busy");
      clearTimeout(timer);
      button.toggleAttribute("data-copied", copied);
      button.title = copied ? "" : copy;
      feedback.textContent = copied ? success : failure;
      timer = setTimeout(() => {
        button.removeAttribute("data-copied");
        button.title = copy;
        feedback.textContent = "";
      }, 2000);
    };
    cleanup.push(() => {
      clearTimeout(timer);
      button.onclick = null;
      button.remove();
      feedback.remove();
    });
  }
  return () => { for (const dispose of cleanup.splice(0)) dispose(); };
}
