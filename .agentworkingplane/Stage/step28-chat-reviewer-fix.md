# Step 28 修复报告：Chat 中 reviewer 返回空内容 / 历史上下文膨胀 / 输入区样式问题

> 日期：2026-12-25
> 对应任务：`2415688a-9c58-4b72-9184-fdb98731e60c`（chat 还是有问题）
> 关联任务：`68279a03-4d6b-42e4-8933-80bc458ee82e`（Chat View 实施）
> 依据：[step27-chat-view.md](./step27-chat-view.md)

## 1. 现象与根因

截图与运行记录显示，在 Chat 中选择 `reviewer` 角色对任务 68279a03 连续运行 3 次，均失败并提示：

`reviewer Agent 未返回任何内容`

查看 `agent-runs.json` 与 `mastra.db`（`mastra_ai_spans` / `mastra_messages`）：

| 项 | 数据 |
| --- | --- |
| 3 次 reviewer 运行 | `failed`，duration 19.4s / 28.7s / 22.4s |
| 每次步骤 | 均跑满 `maxSteps = 6`，全部步骤都在调用 `list_files / search_files / read_file`（每次 11–12 次工具调用），没有任何正文文本 |
| 输入 token | 163,166 → 374,499 → 578,958（逐次暴涨） |
| 根因 1：工具循环 | reviewer 提示词未限制工具调用预算；`opencode-go/deepseek-v4.1-flash` 反复探索仓库直至耗尽步数上限，`textStream` 无正文 → 运行时抛「未返回任何内容」 |
| 根因 2：记忆回放 | Memory `lastMessages: 8` 把上一次的完整任务上下文 Prompt（约 60k 字符）与含 reasoning / tool-call 的 assistant 消息（65k–100k 字符）回放到下一轮，导致重复运行输入 token 成倍增长 |
| 根因 3：UI | 输入框 textarea 出现横向滚动条遮挡 placeholder；同一失败错误在消息气泡与输入区上方横幅重复展示；「拖入即可开始任务」提示覆盖错误横幅的关闭按钮 |

## 2. 修复内容

| 文件 | 改动 |
| --- | --- |
| `server/agent/config.ts` | reviewer 提示词补充：上下文已含任务卡 / 协作记录 / Research，通常无需读文件；整个运行最多调用 2 次只读工具（优先 `read_file`，不要反复 `search_files / list_files`）；达到预算或步数上限前必须停止调用工具并输出完整评审（第一行 `评分：X/5` + 三个小节）；`reviewer.maxSteps` 由 6 收紧为 4 |
| `server/agent/runtime.ts` | 新增运行时兜底：若首轮流式结束后正文为空（模型只调用工具耗尽步数），再次调用 `stream`，使用 `toolChoice: 'none'`、`maxSteps: 1`、不传 `memory`（仅基于 `context.prompt` + 收尾指令输出最终结果），流式 delta 照常发布，usage 累加到本次运行；控制台输出 `[agent] <role> <runId> returned empty text ... retrying with toolChoice=none`；仍为空才抛原错误 |
| `server/agent/mastraRuntime.ts` | Memory 新增 token 预算 `messageHistory: { maxTokens: 12000, atMaxRemoveTokens: 4000 }`（与 `lastMessages: 8` 并存）：超出预算的旧消息不再注入上下文（仍保存在存储中）；线程级 working memory 不受影响；避免历史任务上下文 / 工具轨迹被反复回放 |
| `src/components/project/chat/ChatComposer.tsx` | 输入框增加 `overflow-x-hidden overflow-y-auto [overflow-wrap:anywhere]`，消除横向滚动条；「拖入即可开始任务」提示右移 `right-20`，不再遮挡错误横幅关闭按钮 |
| `src/components/project/ProjectChatPanel.tsx` | 运行失败信息已显示在对应 Agent 消息气泡时，不再在输入区上方重复展示同一错误横幅（角色加载失败等非运行内错误仍显示横幅） |
| `docs/step28-chat-reviewer-fix.md` | 本报告 |

## 3. 验证记录

端到端均走重启后的 `127.0.0.1:4000` dev server（真实模型 `opencode-go/deepseek-v4.1-flash` + GraphQL WS 订阅），使用临时任务并已清理（删除任务、还原 `agent-runs.json` / `sessions.json`、清理 `mastra.db` 中临时任务线程记录、重建上下文地图）。

### 3.1 正常 reviewer 运行（maxSteps = 4）

| 运行 | 结果 |
| --- | --- |
| Run 1 | 28.5s；2 个 model step（`read_file × 2`）；input 43,280 / output 2,880 tokens；输出 2,912 字符，`评分：3/5`；Review 写入（`kind=detail`）；WS 事件 `started 1 / delta 26 / completed 1`，delta 拼接与 `result.text` 完全一致，`reviewBody` 一致 |
| Run 2（同一任务重复运行） | 27.7s；4 个 model step（`read_file × 2` + `updateWorkingMemory`）；input 102,662 / output 2,849 tokens；输出 2,086 字符，`评分：4/5`；Review 写入；delta 与 `result.text`、`reviewBody` 一致 |
| `agentRuns(taskId)` | 两条均为 `completed`，带 `durationMs / inputTokens / outputTokens / reviewId`，无 `error` |
| 对比修复前 | 单步上下文约 21k–25k tokens（修复前约 96k/步、总量 579k）；输入 token 从 163k–579k 降到 43k–103k |

### 3.2 强制兜底路径（临时将 reviewer `maxSteps` 设为 1，验证后已还原为 4 并重启）

| 项 | 结果 |
| --- | --- |
| 运行结果 | 17.0s；首轮仅工具调用无正文 → 日志输出 `[agent] reviewer 40eb4582 returned empty text after tool loop (maxSteps=1); retrying with toolChoice=none`；兜底调用成功输出 1,602 字符（`评分：2/5`）并写入 Review |
| token | 两轮合计 input 29,891 / output 1,296 |
| 订阅 | `started 1 / delta 15 / completed 1`，delta 拼接与 `result.text` 完全一致 |

### 3.3 构建与类型检查

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build`（web + server） | 通过 |
| 浏览器实测 | 本次环境未连接 OpenCode 浏览器，UI 样式修复（滚动条 / 重复错误横幅 / 提示遮挡）未做真实截图复验；已通过代码与构建验证，待用户在浏览器刷新确认 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| reviewer 稳定性 | 提示词收紧后通常 2–4 步内输出评审；即使模型再次陷入工具循环，`toolChoice: 'none'` 收尾生成保证不会返回空内容（评审会按上下文标注「未核对代码」） |
| 上下文成本 | token 预算避免重复运行输入爆炸；线程 working memory 仍可保存跨轮事实（如 Step D 的暗号记忆）；若未来需要长对话连续性，可改为更小的上下文 Prompt + 合理的历史预算 |
| 旧数据 | 用户任务 68279a03 已有的 3 条失败记录仍保留在 `agent-runs.json` 历史中（Review 未生成）；再次在 Chat 中对它运行 reviewer 将使用修复后的配置，历史大消息会被 token 预算裁剪 |
| 配置 | 本次修复未改动模型配置与 `model-config.txt`；dev server 已重启并加载最新代码与模型配置 |

## 5. 下一步

请在有登录会话的浏览器刷新页面后，对任务重新发送一次 reviewer / 评论指令确认：
1. reviewer 正常返回「评分：X/5」评审并写入任务协作记录；
2. 输入区不再出现横向滚动条；
3. 失败错误不再重复显示在横幅中。
