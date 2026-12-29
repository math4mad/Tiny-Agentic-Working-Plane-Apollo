# 许可证扫描与合规记录（Apache-2.0）

> 扫描日期：2026-12-29
> 对应任务：`7c5efb42-c4e8-4f92-9ce8-f5572b3a5b07`（根据外部 Agent 建议做许可证扫描）
> 项目许可证：[Apache License 2.0](../LICENSE)（版权与归属见 [NOTICE](../NOTICE)：Tiny-Agentic-Working-Plane-Apollo，Copyright 2026 math4mad）

## 1. 检查清单执行结果

| 外部建议检查项 | 状态 | 说明 |
| --- | --- | --- |
| 根目录 LICENSE 放入 Apache 2.0 完整全文 | ✅ 已完成 | 仓库根 [LICENSE](../LICENSE)（202 行官方全文） |
| 根目录 NOTICE 写入项目名、版权年份、版权人 | ✅ 已完成 | [NOTICE](../NOTICE)：`Tiny-Agentic-Working-Plane-Apollo` / `Copyright 2026 math4mad` |
| package.json `license` 字段设为 `Apache-2.0` | ✅ 已完成 | 根 `package.json` 与子包 `app/package.json` 均已设置；仓库仅这两个 package.json（`site/` 无独立 package.json） |
| README 顶部添加许可证标识 | ✅ 已完成 | README 标题下 Apache 2.0 徽章 + 「许可证」章节 |
| 确认原型代码版权归属 | ⏳ 需 Human 确认 | 工具无法验证；需项目所有者确认代码为个人独立创作或已获授权以 Apache-2.0 发布（唯一潜在许可风险，见 §5） |
| 依赖许可证兼容性扫描并留记录 | ✅ 已完成 | 见 §2–§4（`pnpm licenses list` 全量扫描） |
| 成熟度声明（外部建议附带） | ⏳ 待确认 | 是否在 README 添加「早期阶段 / 原型」声明及措辞请项目负责人确认 |

## 2. 扫描方法

使用 pnpm 内置许可证扫描（等价于 `license-checker` 的依赖许可证清单）：

```bash
# 生产依赖（dependencies + optionalDependencies）传递闭包
pnpm licenses list --json --prod

# 全部依赖（含 devDependencies）传递闭包
pnpm licenses list --json

# 直接依赖核对（读取各已安装包 package.json 的 license 字段）
```

- pnpm：`12.21.0`
- 扫描范围：当前 `pnpm-lock.yaml` / `node_modules` 安装树（工作区 `package.json`）。
- 注意：`pnpm licenses list` 按安装后的包元数据统计；不包含未安装的 optional 平台原生包以外的情况，也不替代对锁文件来源与源码的审计。

## 3. 扫描结果汇总

### 3.1 直接依赖（根 `package.json`）

| 类别 | 数量 | 许可证分布 |
| --- | --- | --- |
| `dependencies` | 31 | MIT 22、Apache-2.0 7、ISC 2 |
| `devDependencies` | 23 | MIT 20、Apache-2.0 3 |

- 直接生产依赖中 Apache-2.0：`@mastra/core`、`@mastra/libsql`、`@mastra/mcp`、`@mastra/memory`、`@mastra/observability`、`class-variance-authority`、`rxjs`
- 直接生产依赖中 ISC：`lucide-react`、`yaml`
- 其余直接生产依赖（Apollo / React / Redux / GraphQL / Zod / Tailwind merge 等）均为 MIT
- 直接开发依赖中 Apache-2.0：`typedoc`、`typescript`、`typescript-docs`；其余均为 MIT
- **未发现 GPL / AGPL / LGPL / SSPL 等强 Copyleft 直接依赖**

### 3.2 传递依赖（全部许可证类型）

| 范围 | 许可证种类 | 包数量（去重包条目） |
| --- | --- | --- |
| 生产依赖 `--prod` | 10 | 396 |
| 全部依赖（含 dev） | 13 | 580 |

**生产依赖 `--prod` 分布**（396 packages）：

| 许可证 | 包数量 | 兼容性判断（相对 Apache-2.0 分发） |
| --- | --- | --- |
| MIT | 342 | ✅ 兼容（保留版权与许可声明） |
| Apache-2.0 | 21 | ✅ 兼容（保留 LICENSE / NOTICE） |
| BSD-3-Clause | 15 | ✅ 兼容（保留版权与许可声明，不得背书） |
| ISC | 10 | ✅ 兼容（保留版权与许可声明） |
| BlueOak-1.0.0 | 3 | ✅ 宽松许可（类 ISC，保留声明） |
| (AFL-2.1 OR BSD-3-Clause) | 1（`json-schema@0.4.0`） | ✅ 可选 BSD-3-Clause 分支 |
| (MIT AND BSD-3-Clause) | 1（`sha.js@2.4.12`） | ✅ 兼容（同时满足两者声明） |
| 0BSD | 1（`tslib@2.9.1`） | ✅ 兼容 |
| BSD-2-Clause | 1（`dotenv@17.4.2`） | ✅ 兼容 |
| Unlicense | 1（`isbot@5.2.6`） | ✅ 公共领域式许可 |

**全部依赖（含 dev，580 packages）额外出现的许可证**：

| 许可证 | 包 | 位置 | 说明 |
| --- | --- | --- | --- |
| MPL-2.0 | `lightningcss@1.33.0`、`lightningcss-darwin-arm64@1.33.0` | dev 传递依赖（`@tailwindcss/vite` 构建链） | 弱 Copyleft（文件级）；仅作为开发/构建工具使用，不随应用运行时分发；如未来分发构建产物，保留其许可证声明并避免修改源文件即可 |
| CC-BY-4.0 | `caniuse-lite@1.0.30001835` | dev 传递依赖（浏览器兼容数据） | 数据/文档类许可；仅构建工具使用；如分发需保留署名 |
| Python-2.0 | `argparse@2.0.1` | dev 传递依赖（工具链） | 宽松许可（保留声明） |

### 3.3 高风险许可证检查

- **GPL / AGPL / LGPL / SSPL**：生产依赖与全部依赖（含 dev）中均为 **0**。
- **未知 / 缺失许可证（UNKNOWN / UNLICENSED）**：扫描结果中 **0**。
- 早期主要风险点（被静态打包进前端/服务端产物的直接与传递生产依赖）全部为 MIT / Apache-2.0 / ISC / BSD / 0BSD / Unlicense / BlueOak-1.0.0 等宽松许可，与 Apache-2.0 项目兼容。

## 4. 兼容性结论与分发注意事项

1. **总体结论**：当前依赖树与 Apache-2.0 许可兼容，未发现阻止以 Apache-2.0 发布的强 Copyleft 依赖。
2. **需要保留的声明**：MIT / ISC / BSD-2/3-Clause / Apache-2.0 / BlueOak / Python-2.0 等要求在再分发（包括前端 bundle 与服务端 bundle）中保留版权与许可声明。当前 `pnpm build` 产出的 `dist/assets/*.js` 与 `dist-server/index.mjs` 打包了第三方代码，**公开发布二进制/构建产物前建议生成 `THIRD_PARTY_NOTICES.md`（依赖名 + 版本 + 许可证 + 版权行/许可全文）**；源码仓库分发保留 `pnpm-lock.yaml` 与 `LICENSE`/`NOTICE` 即可。
3. **MPL-2.0 的 `lightningcss`**：仅在 dev 构建链中，不进入最终运行产物；不要将修改后的 `lightningcss` 源文件混入仓库分发；如需严格留痕可在 `THIRD_PARTY_NOTICES.md` 一并列出。
4. **Apache-2.0 项目自身**：分发时保留根目录 `LICENSE`、`NOTICE`，修改文件时保留显著变更说明（Apache 2.0 §4(b)）；本项目为源码仓库 + 构建产物，建议在发布包中附 `LICENSE` 与 `NOTICE`。

## 5. 待 Human 确认的手动项

1. **版权归属确认（高风险/唯一法律前置项）**：请项目所有者确认仓库代码为个人独立创作或已获得有权以 Apache-2.0 发布的授权（未使用雇主资源、合作方代码或未授权第三方代码）。本扫描只能检查依赖许可证，不能确认代码版权归属。
2. **成熟度声明**：外部建议提到可在 README 顶部补充项目成熟度/原型阶段声明；如需添加，请确认措辞后加入。
3. **THIRD_PARTY_NOTICES.md**：如近期发布构建产物/Docker 镜像或 npm 包，建议生成并随包附带第三方声明（可基于 `pnpm licenses list --long` 生成）。

## 6. 复现命令（后续更新依赖后重跑）

```bash
pnpm licenses list --json --prod | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(Object.fromEntries(Object.entries(j).map(([k,v])=>[k,v.length]))))})"
pnpm licenses list --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(Object.fromEntries(Object.entries(j).map(([k,v])=>[k,v.length]))))})"
```
