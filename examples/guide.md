---
lang: zh-CN
---
# DocuPress 导出指南

`markdown-it-docu-press` 2.2.0 可以把同一份 Markdown 导出为四种格式。即使同时需要网页、可编辑文档和打印稿，引擎也只渲染一次 Markdown。

## 先生成一个网页

将下面的代码保存为 `preview.mjs`，安装引擎后运行 `node preview.mjs`。

```js [preview.mjs]
import { writeFile } from "node:fs/promises";
import { createExporter } from "markdown-it-docu-press/export";

const doc = createExporter().parse("# DocuPress");
await writeFile("preview.html", await doc.toHTML(), { flag: "wx" });
```

## 复用同一份文档

| 需要做什么 | 调用方法 | 输出文件 |
| --- | --- | --- |
| 离线阅读 | `doc.toHTML()` | guide.html |
| 交给同事修订 | `doc.toDOCX()` | guide.docx |
| 打印 A4 讲义 | `doc.toPDF()` | guide.pdf |
| 分享长图 | `doc.toPNG()` | guide.png |

::: tip 长图有多宽？
默认视口宽 896 像素，按两倍分辨率导出，图片宽度为 $896 \times 2 = 1792$ 像素。
:::

## 导出这份指南

- [x] 将 `guide.md` 和 `export.mjs` 放在同一目录。
- [ ] 确认本机已安装 Chrome 或 Edge，运行 `node export.mjs`。
