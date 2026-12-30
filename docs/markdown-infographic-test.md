# Markdown Infographic 渲染测试

> 用途：在应用内通过任务备注 / Memo / 本地文件预览等任意 `MarkdownView` 场景打开本文件，人工检查四类 infographic 块、暗色主题、窄容器折行与异常回退。语法说明见 [markdown-infographic.md](./markdown-infographic.md)。

## 1. stats 统计卡

```stats
87% | 营收增长
500k | 新增用户
4.9 | 用户评分
12 | 接入团队
```

## 2. cards 信息卡

```cards
lightbulb | 创新 | 用更少的技术表达更多信息
leaf | 可持续 | 沿用现有主题令牌，暗色也清晰
chart-line | 可观测 | 指标与趋势适合用统计卡快速呈现
users | 纯文本卡片 | 省略图标字段时布局依然稳定
```

## 3. callout 高亮提示

```callout
## 结论
只借鉴版式，不引入 infographic-css 原库依赖。

保留 **行内粗体**、`行内代码` 与 [链接](https://example.com)。
```

```callout
无标题提示：整块内容作为正文展示，内部换行会保留。
```

## 4. progress 进度条

```progress
测试覆盖 | 80%
文档完成度 | 12.5
边界夹取（超过 100 应显示 100%） | 150
边界夹取（小于 0 应显示 0%） | -5
```

## 5. 异常回退测试

以下 stats 块格式错误（缺少分隔符），应回退为普通代码块而不是报错或丢内容：

```stats
缺少分隔符的统计行
```

以下未知 info string 应保持普通代码块：

```text
这不是 infographic 块，只是一段普通代码。
```

## 6. 普通 Markdown 回归

普通段落应保持原有排版：**粗体**、*斜体*、`inline code`、[链接](https://example.com)。

- 无序列表项 A
- 无序列表项 B

1. 有序列表项一
2. 有序列表项二

| 列一 | 列二 |
| --- | --- |
| 原有表格 | 正常工作 |
| 暗色模式 | 使用语义令牌 |

---

测试结束。
