# 项目分支与回滚（Project Branch / Merge / Rollback）设计草稿

> 状态：**设计草稿 + 阶段 1（分支容器）+ 阶段 2（合并与回滚主干）+ 阶段 3（精细控制）+ 阶段 4（深度集成）已实现**（实现位于 `feature/project-branch` 分支，待 Human 评审后合并 main）。
> 来源：Asana 体验讨论（对「main project + feature project」的隔离与合并设想 + 「必要时也可以回滚」）。
> 关联调研：[Asana 功能调研报告](../.agentworkingplane/Research/research-asana-app.md)。

---

## 1. 背景与定位

Working Plane 目前的核心协作单元是 **Task Card + Team + 证据闭环（Memo / Submission / Review / TaskAcceptance）+ 稳定 `workingplane://` URI**。项目（Project）下承载任务、Proposal、Cycle、Module、Milestone、Saved View、Document、Automation、Automation Run、Research/Stage 等对象。

当实现规模变大、存在并行方案或希望 Agent 大胆探索时，直接在 main project 上工作会带来三个问题：

1. **污染主项目**：探索性任务、失败方案、实验字段会混入主线；
2. **冲突与进度失真**：并行方向同时改动同一批任务 / 字段，难以判断哪些应合入；
3. **不可安全回退**：合并后发现问题时，缺少结构化、可追溯的撤销机制。

因此引入项目级 **Branch（分支）→ Merge（合并）→ Rollback（回滚）**：

```text
main@rev12
  └─ branch feature-x（base rev12）
       ├─ 任务卡 / Team / Memo / Submission / Review / TaskAcceptance
       └─ MergeRequest → Human 审批 → merged → main@rev13
                                            │
                                            ├─ 发现问题 → RollbackRecord（反向变更）→ main@rev14
                                            │                 └─ feature-x 可 reopen 再合并
                                            └─ 正常继续 → main@rev15 ...
```

设计原则：

- **分支是项目级隔离工作区**，不是简单的「复制项目」；复用现有项目视图、Task Card、Team、证据与 URI 体系。
- **合并是语义合并，不是按行文本合并**：按任务对象与字段做三方 diff。
- **回滚是追加反向变更（revert），不是抹掉历史（reset）**：证据、评论、审计永远保留。
- **Human 掌握高风险门禁**：合并与回滚 main 需 Human 审批；Agent 可以提议与生成影响预览，不能绕过门禁直接改写 main。
- **第一版保持克制**：先覆盖 Tasks / Sections / 字段 / 证据链接；Documents、Attachments、Automations 等逐步纳入。

---

## 2. 核心概念

| 概念 | 说明 |
| --- | --- |
| **Main Project** | 主线项目（`kind = main`，默认值）；源 of truth，分支从它切出、最终合回它 |
| **Project Branch** | 分支项目：`Project(kind = branch, parentProjectId = mainId, baseRevision, ...)`；拥有独立项目视图、任务卡、Member/权限继承与 Agent 作用域 |
| **ProjectRevision / Snapshot** | 项目版本快照（分支创建点、合并点、回滚点、手动 checkpoint）；用于三方合并与恢复依据 |
| **MergeRequest** | 合并请求（类似 PR）：`draft | open | approved | merged | rejected | closed`，承载 diff、冲突、审批人 |
| **MergeRecord** | 已合并记录：来源分支、base/merged revision、已应用变更、冲突解决、审批人、合并人、时间 |
| **RollbackRecord** | 回滚记录：目标 MergeRecord 或 Snapshot、模式、反向变更（inverse diff）、冲突、请求人/审批人、应用时间 |
| **Lineage / Provenance** | `originTaskId`、`mergedFrom`、`mergedIntoTaskId`、`mergedRevision`、`rolledBackBy`、`previousMergeId` 等溯源字段 |
| **originTaskId** | 分支任务派生自 main 的哪张任务卡；分支新增任务为 null，合并到 main 后记录 `mergedFrom` 反向链接 |
| **Diff** | 分支相对 base（创建时快照）与 main 当前状态的差异集合 |

---

## 3. 领域模型草案

> 以下为设计草案；字段命名可在实现前进一步收敛。存储可继续沿用 `<dataDir>/*.json` + 写队列模式（或按现有存储抽象扩展）。

### 3.1 Project 扩展

```json
{
  "id": "project-id",
  "name": "功能發布",
  "kind": "main | branch",
  "parentProjectId": "main-project-id | null",
  "branch": {
    "name": "feature-x",
    "slug": "feature-x",
    "baseRevisionId": "rev-12",
    "baseRevisionHash": "sha256:...",
    "status": "active | merge_requested | merged | reverted | abandoned",
    "purpose": "实现 xxx 功能 / 探索方案 A",
    "createdBy": "actor-id",
    "createdAt": "ISO",
    "updatedAt": "ISO",
    "mergedRevisionId": "rev-13 | null",
    "lastMergeId": "merge-id | null",
    "revertedAt": "ISO | null",
    "reopenedCount": 0
  },
  "version": 1
}
```

- Branch 仍是一条 `Project` 记录，因此现有 `projectId` 外键、项目视图、Saved View、权限、Agent Token `allowedProjectIds`、Inbox、Webhook 过滤可以直接复用。
- 主项目 `kind = main`；分支 `kind = branch` 且 `parentProjectId` 指向 main（是否允许二级分支留作开放问题，MVP 建议单层）。
- 分支的配置（自定义字段、任务类型、状态展示映射、Saved View、Triage/Automation 等）默认继承自主项目创建时的 **配置快照**；后续是否同步由 rebase/配置合并决定。

### 3.2 ProjectRevision / Snapshot

```json
{
  "id": "rev-13",
  "projectId": "main-project-id",
  "parentRevisionId": "rev-12",
  "source": "branch_created | merge | rollback | manual_checkpoint",
  "summary": "Merge feature-x",
  "hash": "sha256:...",
  "createdBy": "actor-id",
  "createdAt": "ISO",
  "snapshot": {
    "tasks": ["...关键字段/版本或完整快照..."],
    "projectConfig": { "...": "字段/类型/视图/automation 引用（不含密钥）" }
  }
}
```

- 至少保存：分支创建点、每次 MergeRecord 后、每次 RollbackRecord 后、手动 checkpoint。
- 实现阶段需评估「完整任务快照」与「基于 Task 版本/事件重建」的存储成本；MVP 可存快照预览 + 必要字段，避免 JSON 无限膨胀（保留策略/压缩）。

### 3.3 MergeRequest

```json
{
  "id": "merge-id",
  "sourceBranchId": "branch-project-id",
  "targetProjectId": "main-project-id",
  "title": "Merge feature-x into main",
  "description": "Markdown 摘要",
  "baseRevisionId": "rev-12",
  "targetRevisionId": "rev-12",
  "status": "draft | open | approved | merged | rejected | closed",
  "createdBy": "actor-id",
  "reviewers": ["actor-id"],
  "approvals": [{ "actor": "actor-id", "at": "ISO", "comment": "..." }],
  "diff": {
    "addedTasks": ["..."],
    "modifiedTasks": ["..."],
    "removedTasks": ["..."],
    "conflicts": ["..."]
  },
  "mergedBy": "actor-id | null",
  "mergedAt": "ISO | null",
  "version": 1
}
```

### 3.4 MergeRecord

```json
{
  "id": "merge-id",
  "sourceBranchId": "branch-project-id",
  "targetProjectId": "main-project-id",
  "baseRevisionId": "rev-12",
  "mergedRevisionId": "rev-13",
  "appliedChanges": {
    "tasksCreated": ["main-task-id"],
    "tasksUpdated": [{ "taskId": "main-task-id", "fields": ["status", "customFields"] }],
    "tasksRemoved": [],
    "evidenceLinked": ["..."]
  },
  "conflictsResolved": ["..."],
  "approvedBy": "actor-id",
  "mergedBy": "actor-id",
  "mergedAt": "ISO",
  "previousMergeId": null
}
```

### 3.5 RollbackRecord

```json
{
  "id": "rollback-id",
  "targetProjectId": "main-project-id",
  "targetMergeId": "merge-id | null",
  "targetRevisionId": "rev-12 | null",
  "mode": "revert_merge | restore_snapshot | revert_task | revert_field",
  "inverseChanges": {
    "tasksToArchive": ["main-task-id"],
    "fieldsToRestore": [{ "taskId": "main-task-id", "field": "status", "from": "completed", "to": "review" }]
  },
  "conflicts": [],
  "requestedBy": "actor-id",
  "approvedBy": "actor-id",
  "appliedBy": "actor-id",
  "appliedAt": "ISO",
  "resultRevisionId": "rev-14"
}
```

### 3.6 Task 扩展字段（分支/合并溯源）

```text
Task.branchMeta?: {
  originTaskId?: ID          // 派生自 main 的哪张任务
  changeType?: "new" | "modified" | "unchanged"
  baseVersion?: Int          // 分支创建时原任务版本
  mergedFromBranchId?: ID
  mergedIntoTaskId?: ID      // 合并后 main 任务 id（分支任务侧）
  mergedRevisionId?: ID
  rolledBackBy?: ID          // 最近一次回滚记录
}
```

- 分支任务的 `id` 独立分配，不复用 main 任务 id（URI 稳定、证据独立）。
- 合并时分支新增任务在 main 新建任务并记录 `mergedFrom`；派生任务映射到原 main 任务 `originTaskId`。
- `Memo / Submission / Review / TaskAcceptance / TaskComment` 保持原有挂载；分支证据不复制正文，只通过 MergeRecord / 链接指向分支原文。

---

## 4. 分支类型与生命周期

| 类型 | 场景 | 起点 | 合并策略 |
| --- | --- | --- | --- |
| **Feature 分支** | 功能/项目阶段开发，拆任务、评审、交付 | main 快照（配置 + 可选任务） | 整分支 Merge Request 合回 main |
| **探索/方案分支** | 同一需求多方案并行比较 | main 快照或空白工作区 | 只合优胜分支，或 cherry-pick 个别任务；其余 abandon |
| **Agent 实验分支** | Agent 在隔离分支探索/生成方案，Human 验收后决定是否合入 | main 快照/空分支 | Human 审批后合并；失败 abandon，不影响 main |
| **Proposal 分支** | 从 Proposal / Initiative 切出的实现分支 | main 快照 + 关联 Proposal | 合并后回写 Proposal 进度/证据（可选） |

### 状态机（分支）

```text
active ──(open MR)──▶ merge_requested ──(approved+merge)──▶ merged ──(revert)──▶ reverted
  │                         │                                │                     │
  │                         └──(reject/close)──▶ active      └──(reopen branch)────┤
  ├──(abandon)──▶ abandoned                                                         │
  └──(reopen from merged? 默认不修改已合并分支；reopen 创建新工作或从 reverted 恢复)──┘
```

- 已合并分支默认**只读快照**（保留视图/历史/diff）；若需继续工作：
  - 在 `reverted` 或 `merged` 上 **reopen**（记录 `reopenedCount`，`previousMergeId` 链接上一次合并），或从分支再切新分支。
- `abandoned` 分支只读归档，不删除审计与任务（可配置清理策略）。

### 创建分支的语义（MVP 建议）

- 必须指定来源 main 与分支名/目的；创建时生成 `ProjectRevision`（base）。
- **配置继承**：自定义字段、任务类型、状态展示映射、Saved View、Triage 规则、Project Config YAML 快照；Automation 是否启用需显式选择（避免集中触发/跨分支写 main）。
- **任务复制选项**：
  - A. **复制全部任务**（快照式，适合中小项目/需要完整上下文）；
  - B. **只复制选中任务**（选中若干 main 任务 + 结构；或空分支只带配置）；
  - C. **完整复制 + 后续 delta**（后续迭代项）。
- 推荐 MVP 同时支持 A/B（创建向导选择「完整快照 / 仅配置 / 选中任务」），并在文档中明确大项目后续可做 Delta/Overlay 优化。

---

## 5. URI 与资源链接

现有 main 项目与任务 URI 不变；新增分支/合并/回滚的稳定 URI 与双向反链：

```text
Main project:   workingplane://workspace/<ws>/project/<mainProjectId>
Branch project: workingplane://workspace/<ws>/project/<mainProjectId>/branch/<branchId>
Branch task:    workingplane://workspace/<ws>/project/<mainProjectId>/branch/<branchId>/task/<taskId>
Main task:      workingplane://workspace/<ws>/project/<mainProjectId>/task/<taskId>
Merge request:  workingplane://workspace/<ws>/project/<mainProjectId>/merge/<mergeId>
Rollback:       workingplane://workspace/<ws>/project/<mainProjectId>/rollback/<rollbackId>
Revision:       workingplane://workspace/<ws>/project/<mainProjectId>/revision/<revisionId>
```

- 分支项目本身仍有独立 `projectId`（用于现有外键/权限/筛选/Agent Token `allowedProjectIds`）；语义 URI 路径保留 main→branch 层级；Web 深链同步支持 `/projects/<mainProjectId>/branches/<branchId>` 或等价路由。
- **Context Links**：`originTaskId` / `mergedFrom` / `mergeId` / `rollbackId` 自动生成实体链接与反链；main 任务详情显示「来源分支」「合并/回滚记录」；分支任务显示「派生自 main 任务」。
- 合并到 main 的新任务：main 新任务 URI 稳定；分支任务保留 `mergedIntoTaskId` 指向 main 任务；两边双向可追溯。

---

## 6. 合并（Merge）语义

### 6.1 三方合并

- **base**：分支创建时快照（`baseRevisionId` 对应的任务/配置）
- **ours**：当前 main（合并前最新）
- **theirs**：分支当前状态

计算三方 diff 后生成 MergeRequest diff 预览；只有进入合并审批通过后才对 main 应用变更。

### 6.2 可合并内容（MVP 范围）

| 对象 | 合并规则 |
| --- | --- |
| **分支新增任务** | 在 main 对应 Section 插入新任务（新建 main 任务，记录 `mergedFrom`/来源 URI）；保留标题、notes、priority、assignee、dueDate、tags、customFields、estimate、milestone、blockedBy 等；Section 按名称/映射解析，不存在则按策略创建/落入默认区段 |
| **分支修改 main 派生任务** | 按字段 diff 更新 main 任务（title、notes、priority、dueDate、assignee、tags、customFields、estimate、status、blockedBy、milestone、moduleIds、cycleId 等）；字段级三方比较 |
| **分支任务删除/归档** | 默认不自动删除 main 任务；可配置为「标记冲突/人工确认」或「移除合入清单」；删除操作只影响分支内派生任务 |
| **证据（Memo / Submission / Review / TaskAcceptance / Comments）** | append-only，不覆盖 main 已有证据；Merge 后在 main 任务时间轴追加「合入自 feature/xxx（含分支任务 URI）」，并建立证据回链；是否把正文复制到 main 由策略决定（MVP 建议链接引用，不复制全文） |
| **Documents / Attachments / Research** | MVP 不做全文/二进制合并；可选项：合并后把分支文档链接/附件索引挂到 main 任务/项目（P2 再做深合并） |
| **Project Config（字段/类型/视图/规则）** | MVP 默认 branch 配置与 main 独立；提供单独「配置合并」阶段或 YAML 对比，不与任务合并混在一起 |
| **Proposal / Cycle / Module / Milestone** | 分支任务合入 main 时，按名称/ID 映射到 main 对应对象；找不到映射则保持空/进入冲突提示（MVP 先做 Milestone/Module 名称映射，其余保守） |

### 6.3 字段级冲突

- 若某字段在 main（自 base 以来）与分支（自 base 以来）**都被修改且值不同** → 标为 `conflict`，不能自动合并。
- 若仅一方修改 → 自动采用修改方；双方修改为相同值 → 无冲突。
- 冲突解决方式（MergeRequest UI）：
  - 采用 main（放弃分支该字段）
  - 采用 branch（覆盖 main）
  - 手动输入/合并（记录 resolver）
- 冲突未清零前「批准/合并」按钮禁用；所有解决记录写入 MergeRecord `conflictsResolved`。
- 字段默认合并策略建议（可后续细化）：
  - 结构化字段（priority/dueDate/assignee/tags/customFields）严格三方；
  - `status` 若 main 在分支创建后发生过状态流转，优先标冲突/人工确认，避免覆盖主线的评审/完成状态；
  - `blockedBy` / 关系类字段按集合增量合并（并检测悬空引用/循环）；
  - `notes` 等长文本不做行级合并，冲突时由人选择或手动合并（避免误伤）。

### 6.4 Cherry-pick

- 支持只选分支中的若干任务（或某任务的部分字段）生成合并项；MergeRequest diff 可勾选纳入范围。
- 用于探索分支只取有价值的成果，避免整分支合入带来的噪声。
- cherry-pick 同样走 diff/冲突/审批门禁，并写入 MergeRecord（记录 `selectedChanges`）。

### 6.5 合并门禁

- MergeRequest 必须由具备权限的 Human 审批（项目 admin/owner 或指定 reviewer）；Agent 不能独自把分支合并进 main（与「Agent 不能 completed」同属高风险门禁）。
- 合并前检查：
  - 分支状态 active/merge_requested，非 abandoned/merged；
  - 冲突全部解决；
  - 审批通过（可结合 TaskAcceptance / Review 证据要求）；
  - main 当前 revision 与 MR 生成时 targetRevision 是否一致：不一致则提示「main 已更新，需要 rebase/刷新 diff」后重新审批或重新计算；
  - 乐观锁/写队列保证原子性，失败不部分写入（或明确事务边界与回滚补偿）。

### 6.6 Main 已前进：Rebase / Sync

- 合并前若 main 有新变更，需要将 main 最新变更同步进分支（rebase/sync）：
  - 重新以 main 最新状态为 ours 计算 diff；
  - 或先将 main 变更合入分支（合并 main→branch），解决冲突后再发起 merge；
  - 分支的 base 更新到新 revision，冲突列表刷新。
- MVP 至少提供「main 已更新，请刷新 diff / resolve」的检测；自动 rebase 可放在阶段 3。

---

## 7. 回滚（Rollback）语义

原则：**默认 revert（追加反向变更），不是 reset（抹掉历史）**。证据、评论、Memo/Submission/Review/TaskAcceptance 永久保留，只追加回滚记录与时间轴提示。

### 7.1 回滚模式

| 模式 | 说明 | 建议阶段 |
| --- | --- | --- |
| **abandon branch** | 合并前放弃分支，main 不变 | MVP（阶段 1） |
| **revert_merge** | 撤销某次 MergeRecord：按 inverse diff 生成反向变更应用到 main，形成新 revision | MVP（阶段 2） |
| **revert_task / revert_field** | 只撤回某张任务或某几个字段的合并影响（cherry-revert） | 阶段 3 |
| **restore_snapshot** | 恢复到某个历史 revision 快照（作为新 revision，不覆盖历史）；适合紧急/管理员场景 | 阶段 3+ |

### 7.2 Revert Merge 的规则

撤销一次合并（生成 `RollbackRecord`，`targetMergeId` 指向 MergeRecord）：

1. **分支新增且合入 main 的任务**：从 main 视图移除/归档（建议 `status = archived/rolled_back` 或移动到项目 archive，保留 tombstone + 来源分支 URI；不做硬删除，避免断掉引用、Context Links、审计与 Agent 证据）。后续可提供显式清理策略。
2. **分支修改过 main 派生任务的字段**：恢复为合并前的值（base/merge 前快照值）。
3. **合并后 main 又被修改的字段/任务**：产生 conflict，需要 Human 选择：
   - 保留后续修改（仅撤销本次合并对该字段的影响）
   - 恢复到合并前值
   - 手动合并
4. **被回滚任务上的后续工作**（合并后有人推进状态/完成/分配/评论）：回滚前给出影响提示；活动记录/评论/证据保留；状态回退需 Human 确认，不静默丢失后续工作。
5. **证据**：main 任务时间轴追加「已回滚自 merge #xxx」；分支任务与分支证据保留并可查看；不删除任何 Memo/Submission/Review/Acceptance/Comment。
6. **分支状态**：`merged → reverted`（记录 `revertedAt`），分支保持只读快照；可 **reopen** 分支继续修正，再发起新 MergeRequest（`previousMergeId` 链接旧合并）。
7. **回滚本身也应可追溯/可再次恢复**：`RollbackRecord` 保存 inverseChanges、审批与结果 revision；需要时可用 restore_snapshot / 再合并恢复（新 revision，不删 RollbackRecord）。

### 7.3 Restore Snapshot（阶段 3+）

- 目标 revision 可以是 merge 前/任意 checkpoint；计算当前 main → 目标 revision 的 diff，作为新的变更应用（新 revision source = restore 或 rollback），保留全部历史。
- 需 Human owner/admin 审批与二次确认；默认排除/提示会受影响的后续任务与证据（证据不删，仅恢复任务字段/归档新增任务等）。

### 7.4 回滚门禁

- **回滚是高影响操作**：仅 Human 项目 admin/owner（或明确授权角色）可直接执行；Agent 可提出 `RollbackRequest`（带 inverse diff 预览/影响分析），但不可绕过 Human 直接回滚 main。
- 回滚前必须展示 **Impact Preview**：涉及任务数、字段恢复、冲突列表、合并后是否有后续编辑/运行/证据。
- 全程审计：`rollback.requested / approved / rejected / applied`；写 Inbox 通知与 Webhook 事件。

---

## 8. 权限与 Agent 治理

| 操作 | 默认权限（草案，需结合现有 `projectAccess` 矩阵对齐） |
| --- | --- |
| 创建分支 | 项目 contributor 及以上（可配置仅 admin/owner） |
| 分支内工作（任务/评论/评审/验收） | 沿用分支项目继承的 workspace + project 角色；private 任务规则、Agent Token `allowedProjectIds`/scope 继续生效 |
| 打开 MergeRequest / cherry-pick | contributor 及以上；审批仅 Human admin/owner 或指定 reviewer（MVP 仅 Human） |
| 合并到 main | Human 审批；Agent 只能生成建议/摘要/预检，不能最终合并 |
| abandon 分支 | 分支创建者或项目 admin/owner |
| 回滚 main | Human admin/owner（或授权审批人）；Agent 只能提议与预览 |
| Snapshot restore | Human owner/admin，二次确认 |
| 读取分支 | 继承 main 项目可见性 + 分支项目成员；private 任务不可见者不泄露（工作量/Insights/搜索/RAG 同理） |

Agent 治理补充：

- 分支天然是 Agent 隔离边界：Agent 运行、Expert/Team、Automations 触发与预算归属可标记 `branchProjectId`；分支内 Agent 不能直接修改 main。
- 合并/回滚都复用现有「Agent 不能 completed」「证据门禁」思路：Agent 可提交 `MergeRequest`/`RollbackRequest`，由 Human 最终确认。
- 分支内 RAG 索引默认不污染工作区 main 知识；合并后通过显式同步/链接纳入（防止未合并草稿被检索泄露）。
- 转移/删除分支：删除需权限与审计；被合并/回滚引用中的分支不可直接硬删（软归档/只读）。

---

## 9. UI / 布局建议

### 9.1 Main 项目

- 项目头部增加 **分支切换器**（下拉）：
  - `main`（默认）+ 活跃分支列表（`feature-x`、`explore-a`...）+ 已合并/已回滚/归档入口
  - 当前分支旁显示 `branch of main@rev12` 等基线信息
- 项目菜单（或切换器内）提供 **「创建分支」** 向导：
  1. 名称/目的；2. 继承配置；3. 复制范围（完整快照 / 仅配置 / 选中任务）；4. 确认 base revision
- 主项目增加 **Branches 面板 / 页签**：活跃分支、待审 MergeRequest、合并历史、已回滚/放弃归档；每行显示 diff 摘要与最近活动。
- 合并历史（History）列出 MergeRecord：查看 diff、**撤销此次合并（revert）**；已回滚显示标签与关联 RollbackRecord。
- 任务行/卡片轻量标记：来自分支、已合并、已回滚；任务详情时间轴展示来源/合入/回滚记录与证据回链。

### 9.2 Branch 项目视图

- 复用现有项目页签/多视图（列表/看板/日历/时间线/仪表盘等）；
- 顶部横幅：`feature/xxx · 基于 main@rev12 · 待合并变更 N · 冲突 M` + **「创建合并请求」** + **「放弃分支」**（按权限）
- 任务卡显示 diff 标记：`新增` / `已修改` / `冲突`；对比 base 查看字段 diff；
- 分支默认 Banner 提示「不会影响 main，合并需审批」。

### 9.3 MergeRequest 页面

- 头部：来源分支 → 目标 main、状态徽标、审批人/审批按钮；
- 摘要：标题/说明（Markdown）、base/target revision；
- **Diff 面板**：
  - 新增任务（列表 + 勾选纳入）
  - 修改任务（按任务展开字段级 old → new diff）
  - 移除/归档（若有）
  - 冲突列表（逐项选择 main / branch / 手动）
- **合并门禁**：冲突清零 + Human 审批后启用「合并」；若 main 已前进则提示刷新 diff / rebase；
- 合并后跳转 MergeRecord 详情/新 revision 摘要，并通知相关成员。

### 9.4 Rollback UI

- MergeRecord 详情提供 **「撤销此次合并」**（回滚预览弹窗）：
  - 反向变更列表（归档新增任务/恢复字段）、冲突列表、影响范围提示（合并后是否被编辑/评论/运行）
  - 选择粒度（整次合并 / 选中任务 / 选中字段，MVP 可先整次合并）
  - 确认（Human 权限）→ 生成 RollbackRecord → 显示结果 revision
- 分支状态显示 `已回滚`，可 **Reopen** 重新工作与再合并。
- 任务详情/时间线展示「已回滚自 merge #xxx」徽标与链接。

---

## 10. 与现有能力衔接

| 现有能力 | 衔接方式 |
| --- | --- |
| **Proposal** | 分支可关联 Proposal（`branchProposalId?`）或从 Proposal 创建；合并后回写 Proposal 任务归属/进度（可选） |
| **Project Config as Code（YAML）** | 分支创建快照/导出/对比复用 `exportProjectConfig/importProjectConfig`；分支配置与 main 的合并可作为后续「配置合并」能力 |
| **TaskAcceptance / Review** | 合并审批可要求分支内任务具备验收记录/证据；Human 合并审批与 Agent 交付验收分离但可互相引用 |
| **Context Links / Backlinks** | 自动提取/生成分支↔main↔MergeRecord↔RollbackRecord 链接；main 任务反链分支来源与证据 |
| **RAG / Documents / Research** | 分支知识默认隔离；合并后显式同步/链接；避免未合并草稿进入工作区共享检索 |
| **Automations / Webhooks / Audit Log** | 新增事件：`project.branch_created / updated / abandoned / merge_requested / merged / rejected / rollback_requested / rolled_back / reopened`；Webhook v2 事件目录与 Audit Log 同步；AuditEvent 带 `projectId`（分支或 main）与 metadata（base/merged revision、mergeId） |
| **Inbox / Notifications** | 合并请求待审、冲突需解决、合并完成/拒绝、回滚请求/完成通知；项目成员/审批人订阅 |
| **Saved Views / Insights / Workload** | 分支视图独立保存；默认聚合/统计仅 main，分支可切换查看；private 任务与项目角色过滤继续生效 |
| **Cycles / Modules / Milestones** | 分支任务合并时按名称/ID 映射到 main；未映射则提示/留空；分支项目独立进度不污染 main |
| **Agent Token / MCP / Remote MCP** | Agent Token `allowedProjectIds` 需包含分支 projectId 才能在分支工作；MCP 工具新增/扩展 `CreateProjectBranch / CreateMergeRequest / GetMergeDiff / MergeProjectBranch / RequestRollback ...`（设计阶段定义，实施时按 Scope 控制） |
| **GraphQL Subscriptions / Realtime** | 分支/合并/回滚状态变化通过 Subscriptions（如 `projectBranchChanged`、`mergeRequestChanged`）推送，前端实时刷新 |

---

## 11. 审计、事件与通知草案

- 审计事件（示例）：
  - `project.branch.created` / `project.branch.updated` / `project.branch.abandoned` / `project.branch.reopened`
  - `project.merge_request.created` / `updated` / `approved` / `rejected` / `closed`
  - `project.branch.merged`（含 base/merged revision、mergeId）
  - `project.rollback.requested` / `approved` / `rejected` / `applied`
- Webhook v2 订阅事件与 Audit Log 对齐；payload 带 `workspace_id`、`projectId`（main 或 branch）、`mergeId/rollbackId`、`previous_attributes`（如分支状态）。
- Inbox 通知：合并请求待审/冲突待解决/合并完成/被拒/回滚完成/分支被放弃（按可见性与成员过滤）。
- 权限：审计读取/导出沿用现有 `workspaceAuditLog/exportAuditLog` 权限；敏感字段（如 token）不写 metadata。

---

## 12. MVP 切片与实施建议

> 每阶段完成后应更新任务卡证据并等待 Human 确认，不一次性实现全部。

| 阶段 | 范围 | 核心交付 | 验收 |
| --- | --- | --- | --- |
| **阶段 0** | 设计定稿 | 本文档 + 开放问题拍板 + 状态机/字段/URI 最终确认 | 文档评审通过 |
| **阶段 1** | 分支容器 | `Project.kind/parentProjectId/branch meta`；创建分支（继承配置 + 复制范围选项）；分支切换器/Banner；分支列表；abandon；按分支作用域的视图/任务/权限/URI | 能从 main 建分支、在分支建任务、不污染 main、切回 main 正常；审计/订阅 |
| **阶段 2** | 合并与回滚主干 | `ProjectRevision` 快照点；MergeRequest + 三方 diff（新增/字段修改/冲突）；Human 审批；合并应用（新增任务+字段更新+证据回链+MergeRecord）；`revert_merge` 回滚（inverse diff + RollbackRecord + 冲突/影响预览）；Branches/History UI | 新增任务/改字段合并正确；冲突可解决；revert 恢复、证据保留、审计完整；Agent 无法绕过 Human |
| **阶段 3** | 精细控制 | cherry-pick 单任务/字段；revert_task/field；rebase/sync main 变更；restore_snapshot；reopen 分支再合并；分支对比视图 | 局部合并/回滚正确；main 前进后可同步；恢复快照不丢历史 |
| **阶段 4** | 深度集成 | 分支感知 Automations/Agent 运行/RAG/Documents/配置合并；MCP 工具面；Proposal/Initiative 联动；Webhook 事件完整化 | Agent 在分支内可安全探索并经 Human 审批合入；知识与自动作用域隔离 |

建议第一阶段先不碰 Documents/Attachments/Automations 的深度合并，也不做跨分支二级嵌套；先验证「任务 + 字段 + 证据 + Merge/Rollback」闭环。

---

## 13. 开放问题 / 待拍板

1. **分支起点与复制策略**：默认复制 main 全部任务快照，还是「仅配置 + 选中任务」？大项目是否需要 Delta/Overlay 层而非复制？
2. **合并后任务身份**：分支新增任务合入 main 时新建 main 任务并保留 `mergedFrom`（推荐），还是复用任务 ID / 采用别名 URI？
3. **合并范围 MVP**：仅 Tasks + Sections + 字段（推荐）还是包含 Documents/Attachments？配置（字段/视图/自动化）是否单独合并？
4. **分支是否绑定 Proposal/Initiative**：任意 Project 可切分支，还是必须从 Proposal 创建？
5. **分支层级**：MVP 单层（main→branch）是否足够？是否允许 branch→branch（feature 分支上的子分支）？
6. **审批规则**：合并/回滚审批人如何指定（项目 admin/owner？Proposal owner？任务 Team reviewer？）；是否需要多级审批？
7. **回滚粒度**：MVP 是否只做整次 merge revert（推荐），阶段 3 再做单任务/字段回滚与任意快照恢复？
8. **存储与性能**：完整快照 vs 基于 Task 版本/事件的差异重建；JSON 文件体量与并发写如何控制；是否需要归档/压缩策略？
9. **Agent 在分支中的边界**：分支内 Agent 能否自动创建 MergeRequest？是否允许 Agent 自动合并到分支（而非 main）？预算/审计如何按分支归集？
10. **分支删除/保留**：已合并/已回滚分支保留多久？是否允许硬删除？归档快照是否计入配额/搜索/RAG？

---

## 14. 非目标与风险提示

- **不是完整 Git**：不做行级代码式合并/变基/重写历史；任务世界只做对象/字段级语义合并，冲突由 Human 决策。
- **不破坏现有状态机与门禁**：Task `open → in_progress → review → completed`、Agent 不能 `completed`、`EVIDENCE_REQUIRED` 等契约不变；分支/合并只在其上增加隔离与审批层。
- **避免分支爆炸与陈旧分支**：Branches 面板展示活跃度/diff 摘要/最后活动；合并或放弃后归档；后续可考虑自动提示关闭过期分支。
- **跨模块权限泄露风险**：分支聚合/统计/搜索/Workload/RAG/Share Links/导出必须继续遵守 `canViewTask`、private 任务、项目角色与 Agent Token 范围；任何新查询都按查看者过滤。
- **数据量增长**：快照/修订/合并/回滚记录会持续累积；实现前需明确保留策略、压缩与索引方案，并在压力基线上验证列表/合并 diff 性能。
- **范围控制**：先做 Task/字段/证据的闭环，避免同时改造 Automations、Documents、Attachments、Agent Runtime 导致战线过长。


---

## 15. 实现记录

### 15.1 阶段 1：项目分支容器（已实现）

实现分支：`feature/project-branch`。范围对应第 12 节阶段 1，未实现合并/回滚（阶段 2+ 待做）。

**领域模型**
- `src/domain/projectBranch.ts`：`ProjectKind`（main / branch）、`ProjectBranchStatus`（active / merge_requested / merged / reverted / abandoned）、`ProjectRevisionSource`、`ProjectBranchMeta`、`ProjectRevision`、`ProjectBranchConfigMapping`，以及名称/slug/元信息归一化与校验纯函数。
- `Project` 新增字段：`kind`、`parentProjectId`、`branch`（旧 `projects.json` 自动归一化为 main / null / null）。
- `Task` 新增 `branchMeta`：`originTaskId / baseVersion / mergedFromBranchId / mergedFromTaskId / mergedIntoTaskId / mergedRevisionId / rolledBackBy`（旧任务归一化为 null）。

**存储**
- 分支项目仍写入 `<dataDir>/projects.json`（`kind='branch'`、`parentProjectId=mainId`、`branch` 元信息）。
- 版本快照写入 `<dataDir>/project-branches.json`：`{ revisions: ProjectRevision[] }`；分支创建时生成 main 的 `branch_created` base revision（`snapshot.tasks` 为分支复制时任务初始状态，按 `originTaskId` 键回写 id）。
- 分支任务仍写入 `<dataDir>/tasks.json`，分支任务 `id` 独立分配、`projectId=branchId`、`branchMeta.originTaskId=mainTaskId`；复制时映射 `parentId / blockedBy`，清空 `proposalId / milestoneId / cycleId / moduleIds / duplicateOf` 等 main 专属引用。

**服务（`server/projectBranches.ts`）**
- `createProjectBranch(input, actorId)`：
  - 仅允许在 main 项目上创建（当前不支持分支嵌套）；同一 main 下 slug 唯一；
  - 继承 main 项目元信息（name / description / overview / estimateSystem / areaId）；
  - 克隆任务类型、自定义字段（`cloneProjectTaskConfig`，新 id 并记录 branch→main 映射）与项目工作流设置；
  - 任务复制范围：`copyTasks` 默认 true 复制全部任务；`taskIds` 非空时只复制选中 main 任务；`copyTasks=false` 且无 `taskIds` 时只建空分支容器；
  - 写 `branch_created` revision（sha256 hash）并回写分支 `baseRevisionId / baseRevisionHash / configMapping`。
- `abandonProjectBranch(branchId)`：active / merge_requested → abandoned（幂等；merged/reverted 拒绝直接放弃）；只修改分支项目元信息，不影响 main。
- `listProjectBranches(mainId)`、`listProjectRevisions(projectId)`、`getProject(projectId)`、`latestRevisionId(projectId)`。
- 配置克隆：`server/customFields.ts` 新增 `cloneProjectTaskConfig(sourceProjectId, targetProjectId)`。

**GraphQL**
- Query：`projectBranches(projectId: ID!): [Project!]!`、`projectRevisions(projectId: ID!): [ProjectRevision!]!`。
- Mutation：`createProjectBranch(input: CreateProjectBranchInput!): Project!`、`abandonProjectBranch(id: ID!): Project!`。
- `Project` 类型新增 `kind / parentProjectId / branch{...}`；`Task` 类型新增 `branchMeta{...}`。
- 审计：`project.branch.created`、`project.branch.abandoned`；发布 `workspaceOrgChanged` 实时事件。

**权限与可见性**
- 分支创建/放弃使用项目 `write_project_content` 能力；`projectBranches/projectRevisions` 需项目可见并按 Agent Token `allowedProjectIds` 过滤。
- 项目成员角色随 main 继承到分支（`server/projectMembers.ts` 在生成访问快照时展开 main → 分支成员关系），guest/commenter 等隔离继续生效。

**前端（最小可用）**
- `ProjectBranchBar`：main 项目显示分支切换器与「创建分支」弹窗（名称 / 用途 / 是否复制任务）；分支项目显示分支徽标、状态、base revision、返回 main 链接与「放弃分支」。
- 分支项目复用现有项目页 / 视图 / 任务详情；侧栏不再把分支平铺为顶层项目（通过分支切换器访问）。
- Apollo `ProjectFields` 片段与 workspaceOrg API 同步分支字段；`createProjectBranch / abandonProjectBranch` 客户端方法。

**测试**
- `tests/server/projectBranches.test.ts`：分支创建 + 配置克隆 + 任务复制/溯源/映射、空分支与选中任务、同名/非法参数、abandon 幂等与 main 不受影响、GraphQL 字段与权限、guest/commenter 继承、旧项目归一化、配置克隆映射。

**与设计草稿的差异（阶段 1 说明）**
- 分支 URI 已补充语义路径 `workingplane://workspace/<ws>/project/<mainId>/branch/<branchId>` 与分支任务 `.../task/<taskId>`（见 `docs/project-branch-source-of-truth.md` 第 3 节）；旧 `project/<branchProjectId>` / `task/<taskId>` 路径继续兼容解析，main 项目/任务 URI 保持不变。
- 分支项目独立拥有克隆后的任务类型 / 自定义字段 / 工作流设置；SavedView / Triage 规则 / Automation / Documents / Milestones / Cycles / Modules 的复制或合并留待后续阶段。
- 分支复制时清空 milestone / cycle / module / proposal 引用；合并/回滚语义（阶段 2）尚未实现。


### 15.2 阶段 2：合并与回滚主干（已实现）

范围对应第 12 节阶段 2，实现分支 `feature/project-branch`。

**领域模型（`src/domain/projectBranch.ts`）**
- 新增 `MergeRequestStatus`（draft/open/approved/merged/rejected/closed）、`RollbackMode`（revert_merge/restore_snapshot/revert_task/revert_field）、`MergeableTaskField`（title/notes/priority/bucket/status/dueDate/tags/assigneeId/estimate/delegate/typeId/customFields/blockedBy）。
- 新增 `TaskFieldDiff`、`MergeTaskChange`、`MergeConflict`、`MergeConflictResolution`、`MergeDiffSnapshot`、`MergeApproval`、`MergeRequest`、`MergeRecord`（含 appliedChanges.tasksCreated/tasksUpdated 的 before/after 值）、`RollbackConflict`、`RollbackRecord` 及归一化函数。

**存储（`<dataDir>/project-branches.json`）**
- 扩展为 `{ revisions, mergeRequests, mergeRecords, rollbackRecords }`；旧文件缺少新数组时自动补空。

**服务（`server/projectBranchMerge.ts`）**
- 三方 diff `computeMergeDiff`：base = 分支创建 base revision 快照，main = 当前 main 任务，branch = 当前分支任务；按字段比较；分支变更自动应用，main/branch 同字段不同变更进入冲突；分支新增任务（`originTaskId=null`）进入 added；`__missingInMain` 处理主项目任务被删除的冲突；已合并且未回滚的分支新增任务在 reopen 后跳过重复合并。
- `createMergeRequest`：校验分支状态（active/merge_requested）、无进行中 MR；计算 diff、targetStateHash（main 状态 hash）、sourceStateHash（分支状态 hash）、baseRevisionId、targetRevisionId；写入 open MR，分支状态 → merge_requested。
- `refreshMergeRequest`：重算 diff/双 hash/targetRevision，清空 conflicts resolutions 与审批并回到 open；支持 expectedVersion。
- `resolveMergeConflict`：校验冲突存在，choice=main/branch/manual（manual 必须带 value）；记录 resolution（谁/何时/值）；已批准 MR 回到 open 并清空审批；支持 expectedVersion。
- `approveMergeRequest`：要求无未解决冲突且 main/branch 状态 hash 未变；追加 approvals；状态 → approved。
- `rejectMergeRequest`：状态 → rejected，分支回到 active。
- `mergeProjectBranch`：要求 approved + expectedVersion + 未解决冲突清零 + target/source state hash 未变；应用新增任务（创建 main 任务、记录 `mergedFrom...` 与 `mergedIntoTaskId`、映射 customFields/typeId/blockedBy、`evidence` 不覆盖）、字段更新（`applyTaskPatch` 更新 main 任务并记录 before/after）、写 branch 任务 mergedInto 溯源；生成 `merge` revision、`MergeRecord`；分支状态 → merged；返回 `MergeProjectBranchResult`。
- `rollbackProjectMerge`：revert_merge 撤销整次合并：
  - 本次合入的新增 main 任务：若合并后未被修改（无 force）则删除，并清理分支任务 mergedIntoTaskId/记录 rolledBackBy；被修改则产生 conflict，需 `force: true`；
  - 本次合入的字段修改：恢复合并前值（before）；若合并后 main 又修改则 conflict，需 force；
  - 写 `rollback` revision、`RollbackRecord`（inverseChanges/conflicts/forced/reason/resultRevisionId）；分支状态 → reverted；不可重复回滚。
- `reopenProjectBranch`：merged/reverted → active，reopenedCount++，记录 previousMergeId。
- 查询：`listMergeRequests(projectId)`（target 或 source）、`getMergeRequest(id)`、`listMergeRecords(projectId)`、`getMergeRecord(id)`、`listRollbackRecords(projectId)`；`enrichMergeRequest` 派生 conflict 的 resolved/resolution。
- 状态 hash 比较避免使用旧 MR 合并：main 或 branch 在 MR 创建/刷新后被修改时，批准/合并会返回「main 已更新/分支已更新，请先刷新合并请求」。
- 回滚 MVP 说明：本次合入的新增 main 任务采用从 tasks 数组删除的方式撤销（RollbackRecord 保留 inverseChanges 与分支侧证据）；未实现软 tombstone / 部分回滚 / 快照恢复（留待阶段 3）。

**GraphQL**
- Query：`mergeRequests(projectId)`、`mergeRequest(id)`、`mergeRecords(projectId)`、`rollbackRecords(projectId)`。
- Mutation：`createMergeRequest(input)`、`refreshMergeRequest(id, expectedVersion)`、`resolveMergeConflict(input, expectedVersion)`、`approveMergeRequest(id, comment, expectedVersion)`、`rejectMergeRequest(id, reason, expectedVersion)`、`mergeProjectBranch(id, expectedVersion)`、`rollbackProjectMerge(id, input{reason, force})`、`reopenProjectBranch(id)`。
- 类型：`MergeRequestStatus`、`RollbackMode`、`TaskFieldDiff`、`MergeTaskChange`、`MergeConflict`、`MergeDiff`、`MergeApproval`、`MergeRequest`、`MergeRecord`、`RollbackRecord`、`MergeProjectBranchResult`、`RollbackProjectMergeResult` 及对应输入。
- 权限门禁：
  - create/refresh/resolve/reopen：需项目可见 + 分支 `write_project_content`；Agent/Human 均可（reopen 需 WORKSPACE_WRITE）。
  - approve/reject：仅 Human，且需 target main 项目 `manage_project_members`（项目 admin / 工作区 owner/admin）。
  - mergeProjectBranch：仅 Human，需 target main 项目 `write_project_content`（必须已有 Human 审批）。
  - rollbackProjectMerge：仅 Human，需 target main 项目 `manage_project_members`。
- 审计事件：`project.branch.merge_requested`、`refresh`、`conflict_resolved`、`merge_request_approved`、`merge_request_rejected`、`merged`、`rollback_applied`、`reopened`；合并/回滚后刷新 Context Links 索引并发布 `workspaceOrgChanged`。

**前端最小 UI**
- `src/api/projectBranches.ts`：MergeRequest / MergeRecord / RollbackRecord 的 Apollo 查询与变更封装。
- `src/components/project/ProjectBranchPanel.tsx`：分支与合并面板（创建/刷新/批准/拒绝/合并请求、diff 新增任务/字段 old → new/冲突解决 main·branch·manual、合并历史、撤销此次合并（冲突时可 confirm 强制回滚）、回滚记录、重新打开分支）。
- `ProjectBranchBar` 增加「分支与合并」入口；操作完成刷新 workspaceOrg 与任务列表。

**测试**
- `tests/server/projectBranchMerge.test.ts` 7 项：合入新增任务与字段更新 + 溯源 + 证据不被覆盖、冲突解决（main/branch/manual）与审批门禁、main/branch 变化 stale 检测与 refresh、回滚（force/冲突/证据与状态恢复/reopen 再合并）、拒绝合并回 active、GraphQL 权限（Agent/contributor 不能审批/合并/回滚，Human owner 可）、自定义字段/类型 clone 映射合并与回滚恢复。

**与阶段 2 设计差异 / 后续**
- 合并/回滚暂无 Inbox 通知与 Webhook 事件（阶段 4 统一深度集成时补）。
- 合并/回滚暂不处理 Documents/Attachments/Research/Milestones/Cycles/Modules 的合并映射；当前合并只覆盖任务字段与溯源。
- 回滚为整次合并 revert_merge（MVP）；cherry-pick、rebase、restore_snapshot、revert_task/field 留待阶段 3。


### 15.3 阶段 3：精细控制（已实现）

范围对应第 12 节阶段 3，实现分支 `feature/project-branch`。

**Cherry-pick / 选择合并**
- `MergeSelection`（`addedTaskIds: string[] | null`、`modified: Record<taskId, fields[]> | null`；null 表示全部）领域模型 + 归一化；`MergeRequest.selection` 持久化。
- `createMergeRequest(input.selection?)` 与 `updateMergeSelection(id, selection, expectedVersion)`：按选择范围过滤完整三方 diff（新增任务、修改任务、冲突），更新 diff/hash/清空 resolutions 与 approvals 并回到 open。
- `mergeProjectBranch` 在合并时按 MR `selection` 过滤 diff，只应用被选中的新增任务/字段；本地状态 hash 校验与冲突检查仍针对完整分支/主线状态。
- GraphQL：`MergeSelectionInput`、`MergeRequest.selection { addedTaskIds modified }`、`updateMergeSelection` mutation。

**局部回滚（cherry-revert）**
- `RollbackProjectMergeInput` 增加 `mode`（默认 `revert_merge`，支持 `revert_task` / `revert_field`）与 `targets: [{ taskId, fields? }]`。
- `rollbackProjectMerge` 支持：
  - `revert_task`：按目标任务（main 任务 id 或分支任务 id）撤销本次合入的新增任务（删除）或恢复该任务全部合并字段；
  - `revert_field`：只恢复指定任务的指定字段（from → to）；
  - 局部回滚记录 `RollbackRecord.mode = revert_task/revert_field`，分支状态保持 `merged`（仅记录 lastRollbackId 与任务 rolledBackBy）；目标无匹配/无 fields 报错；合并后被改仍走冲突/force；
  - 整次 `revert_merge` 仍分支状态 → `reverted`，重复整次回滚仍拒绝。
- GraphQL：`RollbackTargetInput`、`RollbackProjectMergeInput.mode/targets`。

**Rebase / sync 分支**
- 领域枚举 `ProjectRevisionSource` 增加 `rebase`、`restore_snapshot`。
- `rebaseProjectBranch(branchId, actorId)`：
  - 要求分支状态 active / merge_requested；
  - 对每个派生分支任务按字段比较 base/main/branch：main 单边修改且分支未改 → 将 main 值转换到分支空间（typeId / customFields / blockedBy 映射）后应用到分支任务；分支未改 main 已改才应用；
  - main 与分支同时修改同字段且不同 → 收集冲突并报错「rebase 存在冲突…」，不写入（原子失败）；
  - 成功后将当前 main 任务投影为分支空间的新 base 快照，写入 `projectId = branchId` 的 `rebase` revision，更新分支 `baseRevisionId/baseRevisionHash`；返回 `RebaseProjectBranchResult { branch, revision, appliedTasks, appliedFields }`；
  - GraphQL mutation `rebaseProjectBranch(id)`，审计 `project.branch.rebased`。

**Restore Snapshot**
- `restoreProjectSnapshot(projectId, revisionId, actorId)`：
  - 仅 main 项目 + 目标 revision 必须属于该项目；
  - 按快照任务恢复 main 任务（同 id 覆盖字段并递增 version；快照缺失的当前 main 任务被移除；快照存在但当前缺失的任务被恢复）；其他项目任务与证据（Memo/Submission/Review/Acceptance/Comments）不动；
  - 生成新的 `restore_snapshot` revision（parent = 最新 main revision），保留全部历史；
  - GraphQL mutation `restoreProjectSnapshot(projectId, revisionId)`：仅 Human 项目 admin/owner（`manage_project_members`）；审计 `project.branch.snapshot_restored`。
- `ProjectRevisionSource` GraphQL enum 增加 `rebase` / `restore_snapshot`。

**分支对比视图**
- `getBranchDiffPreview(branchId)` 计算完整 diff（不应用 selection；冲突 resolved=false）；GraphQL Query `projectBranchDiff(branchId)`。
- 前端 `ProjectBranchPanel` 增加：当前分支对比 main 预览（新增/修改/冲突）、同步 main（Rebase）按钮、历史快照列表与「恢复此快照」按钮。
- 前端 API `src/api/projectBranches.ts` 增加 `fetchProjectRevisions`、`fetchProjectBranchDiff`、`updateMergeSelection`、`rebaseProjectBranchApi`、`restoreProjectSnapshotApi`。

**只读快照与归档策略**
- `assertProjectBranchWritable(projectId)`：分支状态为 `merged / reverted / abandoned` 时拒绝对其任务进行创建、更新、状态转换、认领/释放、删除（`server/tasks.ts` 统一守卫）。
- `reopenProjectBranch` 后状态回到 active 恢复可写；已合并/已回滚/已放弃分支保持只读快照（不提供物理清理/删除接口，避免破坏引用与审计；后续可加归档清理策略）。

**测试**
- `tests/server/projectBranchAdvanced.test.ts` 6 项：cherry-pick 选择（新增任务 + 字段）与 updateMergeSelection、局部回滚 revert_task / revert_field、rebase 应用 main 单边变更 + 冲突中止 + base revision 更新、restore snapshot 恢复与历史保留、只读快照与 reopen 恢复可写、GraphQL projectBranchDiff / rebaseProjectBranch / restoreProjectSnapshot 权限 / 局部回滚。

**与阶段 3 设计的差异 / 后续**
- Rebase 冲突为「检测到即中止并提示」，暂不提供自动冲突标记写入分支或强制选择策略；需要先解决冲突再 rebase。
- Restore snapshot 仅支持 main 项目、无独立 RollbackRecord（以 restore_snapshot revision + 审计记录）；不清理其他项目/分支任务。
- 分支清理/归档暂无物理删除或配额策略；仍以状态（merged/reverted/abandoned）作为只读快照。
- Inbox/Webhook 通知、Agent 在分支内受限运行、RAG/Documents/Config 合并留待阶段 4。


### 15.4 阶段 4：深度集成（已实现）

范围对应第 12 节阶段 4，实现分支 `feature/project-branch`。

**分支作用域 Automations / Webhook / Audit**
- Automations（`src/domain/automation.ts`、`server/automations.ts`）：
  - `taskEventMatchesAutomation` 增加项目作用域：`automation.projectId` 非空时仅匹配同项目任务事件（分支自动化不会响应 main 任务事件，main 自动化也不会响应分支任务事件）；
  - `runAutomation` 解析目标任务所属项目：自动化 `projectId` 与目标任务项目不一致时拒绝（「自动化仅作用于所属项目」）；目标项目属于 merged / reverted / abandoned 分支时经 `assertProjectBranchWritable` 拒绝（只读快照不再触发自动化）；
  - 分支任务运行仍复用 Agent Runtime / Expert / 预算账本（`AgentRunRecord.projectId` / usage ledger `projectId` 记录分支 projectId，天然按分支归集）。
- Webhook v2（`src/domain/webhook.ts` + resolvers）：
  - 新增事件前缀 `project_branch`，事件：`project_branch.created / abandoned / merge_requested / merged / rejected / rollback_applied / reopened / rebased / snapshot_restored / config_merged`；
  - 分支相关 mutation 成功后 `emitBranchWebhook` 发送事件，data 统一带 `branchId`、`mainProjectId`、`mergeRequestId / revisionId / proposalId` 等与 actor；
  - `emitWebhookEventSafe` 的 `projectId` 在分支操作取分支 id，合并/回滚/恢复 main 操作取 main id，供 Webhook 端点 `projectIds` 过滤。
- Audit：原有 `project.branch.*` 审计事件保留（含 branch.created/abandoned/merge_requested/merged/rollback_applied/reopened/rebased/snapshot_restored/config_merged 等）；Webhook 与审计均记录分支与主项目上下文。

**Agent 在分支内运行**
- 分支任务可通过既有 Task/Team/delegate/Expert/Agent Runtime 运行（`AgentRunRecord.projectId = branchId`、usage ledger projectId = branchId，预算/审计按分支归集）；
- Agent Token 对分支的访问仍需 `allowedProjectIds` / scope / 项目角色校验；分支成员角色由 main 继承（阶段 1）。
- Agent 可经 GraphQL/MCP 创建 MergeRequest / refresh / resolve / rebase（需 WORKSPACE_WRITE + 分支 write_project_content）；但不能批准、拒绝、合并、回滚 main 或恢复快照：
  - GraphQL resolver `requireHumanOperator` + target main `manage_project_members` / `write_project_content` 门禁；
  - 远程 MCP `HUMAN_ONLY_TOOLS` 隐藏 `ApproveMergeRequest / RejectMergeRequest / MergeProjectBranch / RollbackProjectMerge / RestoreProjectSnapshot / MergeBranchProjectConfig`。

**RAG / Documents / Research 分支隔离（`server/rag.ts`）**
- `collectSharedRagSources` 读取工作区项目列表，识别分支项目：
  - 未合并/已回滚/已放弃分支（active / merge_requested / reverted / abandoned）的 Documents、Research 附件、Proposals、Memo 不进入工作区共享 RAG 源；
  - 分支任务副本（projectId 为分支）始终跳过（合并后的任务已写入 main，避免重复）；已合并（merged）分支的文档/研究附件可被共享检索（合并即显式同步）；
  - 本地关键词回退与 LightRAG 共用同一 `collectSharedRagSources`，隔离一致；私有任务/文档继续排除。

**Project Config 分支对比与合并（`server/projectConfig.ts` + GraphQL/MCP）**
- `compareBranchProjectConfig(branchId)`：分别导出分支与 main 配置包，排除项目身份元信息（name/description/overview/estimateSystem）后做递归 diff，返回 `entries: [{ path, branchValue, mainValue }]`（最多 500 项）；
- `mergeBranchProjectConfig(branchId, { dryRun, conflictPolicy, actor })`：导出分支配置 → 保留 main 项目身份元信息（避免分支名覆盖 main name）→ 通过 `importProjectConfig` 校验/合并到 main（支持 dryRun / skip|merge|overwrite；敏感字段校验、不覆盖运行时任务与活动）；
- GraphQL：Query `compareBranchProjectConfig(sourceBranchId)`；Mutation `mergeBranchProjectConfig(sourceBranchId, dryRun, conflictPolicy)`（仅 Human 工作区 owner/admin；审计 `project.branch.config_merged`；应用成功刷新 links 并发布 workspaceOrgChanged + Webhook `project_branch.config_merged`）。

**Proposal / Initiative 联动**
- `ProjectBranchMeta.proposalId`（可选）：`CreateProjectBranchInput.proposalId` 校验 Proposal 属于 main 项目；创建分支时默认（未传 taskIds 且 copyTasks=true）只复制该 Proposal 名下任务；分支 meta 持久化 `proposalId`；
- `MergeRecord.proposalId` 记录来源 Proposal；合并创建的新 main 任务自动写入 `proposalId = 分支 proposalId`，使 Proposal 进度/任务列表自动包含合并结果；回滚整次合并会移除新增任务，Proposal 进度同步回退；
- GraphQL：`ProjectBranchMeta.proposalId`、`MergeRecord.proposalId`、`CreateProjectBranchInput.proposalId`；`getProposal` / Proposal 进度沿用现有实时推导。

**MCP 工具面（`mcp/operations/*.graphql` + `server/remoteMcp.ts` + 重新生成 schema）**
- 新增操作（共 22 个，已重新生成 `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts`）：
  - Query：`ListProjectBranches`、`ListProjectRevisions`、`ListMergeRequests`、`GetMergeRequest`、`GetMergeDiff`、`ListMergeRecords`、`ListRollbackRecords`、`CompareBranchProjectConfig`；
  - Mutation：`CreateProjectBranch`、`AbandonProjectBranch`、`CreateMergeRequest`、`RefreshMergeRequest`、`ResolveMergeConflict`、`UpdateMergeSelection`、`ApproveMergeRequest`、`RejectMergeRequest`、`MergeProjectBranch`、`RollbackProjectMerge`、`ReopenProjectBranch`、`RebaseProjectBranch`、`RestoreProjectSnapshot`、`MergeBranchProjectConfig`；
- Scope 映射：读取类 → `WORKSPACE_READ`；创建/放弃分支、创建/刷新/解决冲突/选择更新/重开/rebase → `WORKSPACE_WRITE`；Human-only 操作（approve/reject/merge/rollback/restore/config merge）加入远程 MCP `HUMAN_ONLY_TOOLS`，Agent 无法经远程 MCP 看到，且本地/GraphQL resolver 仍强制 Human 门禁；`ResolveMergeConflict` 等受分支项目 `write_project_content` 与 Agent `allowedProjectIds` 限制。

**测试**
- `tests/server/projectBranchIntegration.test.ts` 5 项：自动化项目/分支作用域与只读分支拒绝、RAG 分支文档/任务隔离与合并后文档可见、分支配置对比与安全合并（保留 main 身份）、Proposal 创建分支 + 合并回写/回滚、分支 Webhook 事件与 MCP 操作/Scope 清单。
- 累计测试：81 文件 / 403 项全部通过。

**阶段 4 说明 / 未做项**
- 分支任务在 Agent Runtime/预算账本中已按 `projectId = branchId` 归集，未新增独立「分支预算」字段（沿用现有 Expert / Agent Token / usage ledger 归集方式）。
- `Rebase` 冲突仍为中止式（不自动写入冲突标记）；Config 合并复用 `importProjectConfig` 的校验与安全边界，不单独做字段/任务类型配置合并（当前配置包覆盖工作流/guidance/视图/规则/自动化/专家/Skill）。
- 未实现 Documents/Research 的自动合并/链接同步动作；当前以「merged 分支文档进入共享 RAG」作为显式合并后的知识同步，其他文档迁移可通过手动创建/复制处理。
