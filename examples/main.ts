import { createMarkdown, type StreamUpdate } from "markdown-it-docu-press";
import { createTypewriter } from "markdown-it-docu-press/typewriter";
import { createDomSink } from "markdown-it-docu-press/dom";
import "markdown-it-docu-press/theme.css";
import "./demo.css";

const md = createMarkdown({
  components: {
    note: ({ title, html, escapeHtml }) =>
      `<details class="note" open><summary>${escapeHtml(title || "提示")}</summary>${html}</details>`,
  },
});

const source = document.querySelector<HTMLTextAreaElement>("#source")!;
const output = document.querySelector<HTMLElement>("#output")!;
const play = document.querySelector<HTMLButtonElement>("#play")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const status = document.getElementById("status")!;
const setText = (id: string, value: number | string) => {
  document.getElementById(id)!.textContent = String(value);
};

function setTheme(dark: boolean) {
  document.body.dataset.theme = output.dataset.theme = dark ? "dark" : "light";
  setText("theme-label", dark ? "浅色模式" : "深色模式");
}
setTheme(matchMedia("(prefers-color-scheme: dark)").matches);
document.getElementById("theme")!.onclick = () => setTheme(output.dataset.theme !== "dark");

function preview(simulate = false) {
  const text = source.value;
  output.replaceChildren();
  const apply = simulate ? undefined : createDomSink(output);
  let chunks = 0;
  let updates = 0;
  for (const id of ["chunks", "updates", "keep", "remove", "insert"]) setText(id, 0);

  function onUpdate(update: StreamUpdate) {
    apply?.(update);
    const { start, deleteCount, html } = update.patch;
    if (!deleteCount && !html) return;
    setText("updates", ++updates);
    setText("keep", start);
    setText("remove", deleteCount);
    setText("insert", html.length);
  }
  const stream = simulate ? createTypewriter(md, output, { onUpdate }) : md.createStream({ onUpdate });

  function send(chunk: string) {
    if (!chunk) return;
    stream.push(chunk);
    setText("chunks", ++chunks);
  }

  // 普通预览一次提交全部文本。回放用大小不等的分片模拟模型响应。
  play.disabled = !text;
  if (!simulate) {
    status.textContent = "即时预览";
    play.textContent = "开始播放";
    send(text);
    stream.end();
    return;
  }

  const chars = Array.from(text);
  let offset = 0;
  const sizes = [24, 12, 36, 18];
  const timer = window.setInterval(() => {
    const part = chars.slice(offset, offset + sizes[chunks % sizes.length]!);
    send(part.join(""));
    offset += part.length;
    if (offset === chars.length) {
      window.clearInterval(timer);
      status.textContent = "逐字淡入";
      void Promise.resolve(stream.end()).then(complete);
    }
  }, 140);

  function complete() {
    stream.dispose();
    status.textContent = "播放完成";
    source.readOnly = reset.disabled = false;
    play.textContent = "重新播放";
    play.onclick = () => preview(true);
  }

  status.textContent = "正在接收";
  source.readOnly = reset.disabled = true;
  play.textContent = "立即完成";
  play.onclick = () => {
    window.clearInterval(timer);
    send(chars.slice(offset).join(""));
    if ("finish" in stream) stream.finish();
    if (offset < chars.length) complete();
  };
}

play.onclick = () => preview(true);
source.oninput = () => preview();
reset.onclick = () => {
  source.value = source.defaultValue;
  preview();
};
preview();
