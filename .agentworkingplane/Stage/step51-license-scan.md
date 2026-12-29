# Step 51 报告：许可证扫描与 Apache-2.0 合规核对

> 日期：2026-12-29
> 对应任务：`7c5efb42-c4e8-4f92-9ce8-f5572b3a5b07`（根据外部 Agent 建议做许可证扫描）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/7c5efb42-c4e8-4f92-9ce8-f5572b3a5b07`
> 结论：依赖树与 Apache-2.0 兼容，未发现 GPL/AGPL/LGPL/SSPL；唯一需 Human 确认的是代码版权归属。

## 1. 执行清单

- ✅ LICENSE（Apache 2.0 全文）、NOTICE（项目名 / 2026 / math4mad）已在根目录；
- ✅ `package.json` 与 `app/package.json` 的 `license` 字段均设为 `Apache-2.0`（仓库内仅有这两个 package.json）；
- ✅ README 顶部徽章与「许可证」章节，并链接扫描记录；
- ✅ 依赖许可证扫描：`pnpm licenses list --json --prod`（396 packages / 10 类）与 `--json`（580 packages / 13 类）；结果记录于 [docs/license-compliance.md](../../../docs/license-compliance.md)；
- ✅ 直接依赖核对：31 个 dependencies（MIT 22 / Apache-2.0 7 / ISC 2）、23 个 devDependencies（MIT 20 / Apache-2.0 3）；
- ✅ 风险检查：GPL / AGPL / LGPL / SSPL = 0；UNKNOWN / UNLICENSED = 0；MPL-2.0 仅 dev 传递依赖 `lightningcss`（构建工具，不进入运行时产物）；
- ⏳ 待 Human 确认：代码版权归属声明（工具无法验证）；是否添加成熟度声明；是否生成 `THIRD_PARTY_NOTICES.md` 随构建产物分发。

## 2. 变更文件

- `app/package.json`：补充 `"license": "Apache-2.0"`；
- `docs/license-compliance.md`：完整扫描记录与兼容性结论（新增）；
- `docs/README.md`：文档索引新增许可证扫描记录；
- `README.md`：许可证章节链接扫描记录。

## 3. 验证

- `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm check:runtime` 均通过；本次仅新增合规文档与 package.json 元数据，无运行时代码改动。
- 复现命令与结果表见 `docs/license-compliance.md` §2–§3、§6。
