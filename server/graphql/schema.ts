/**
 * GraphQL schema：任务卡（Task）与多角色 Team、协作记录（Activity）、
 * 工作区 / 上下文地图 / 研究报告、Stage / README / Git 信息。
 *
 * 枚举值沿用领域层的字面量（小写或下划线），避免前后端做大小写映射。
 */
export const typeDefs = /* GraphQL */ `
  """执行者类型：Human 或 Agent。"""
  enum ActorKind {
    human
    agent
  }

  """任务归属清单。"""
  enum TaskBucket {
    inbox
    today
    anytime
    someday
    pending
  }

  """任务来源：手动 / Agent / 表单 / Webhook / 导入。"""
  enum TaskOrigin {
    manual
    agent
    form
    webhook
    import
  }

  """Triage 分诊状态：未进入分诊 / 待分诊 / 已接受 / 已拒绝 / 重复 / 稍后。"""
  enum TriageState {
    none
    pending
    accepted
    declined
    duplicate
    snoozed
  }

  """任务生命周期状态：待办（todo）、进行中（doing）、待评审（review）或已完成（done）。"""
  enum TaskStatus {
    open
    in_progress
    """待评审：Agent 执行完成后提交人类评审。"""
    review
    completed
  }

  """任务可见性：工作区成员可见，或仅参与者 / 指定成员可见。"""
  enum TaskVisibility {
    workspace
    private
  }

  """任务优先级。"""
  enum TaskPriority {
    high
    medium
    low
  }

  """任务卡上的一个 Team 角色配置。"""
  type TeamRole {
    role: String!
    assignee: String!
    kind: ActorKind!
    modelId: String
  }

  """任务卡互动计数：Human 与 Agent 分别记录点击与阅读次数。"""
  type TaskEngagement {
    humanClicks: Int!
    humanReads: Int!
    agentClicks: Int!
    agentReads: Int!
  }

  """任务卡互动计数变化事件（用于实时刷新卡片上的 Human 点击数）。"""
  type TaskEngagementChange {
    taskId: ID!
    engagement: TaskEngagement!
    """触发主体：human 或 agent。"""
    actorKind: ActorKind!
    """事件类型：click / read / click+read。"""
    event: String!
    at: String!
  }

  """任务委派类型：工作区 Agent Token 或持久化专家（Expert）。"""
  enum TaskDelegateKind {
    agent
    expert
  }

  type TaskDelegate {
    kind: TaskDelegateKind!
    id: ID!
    name: String!
    modelId: String
  }

  input TaskDelegateInput {
    kind: TaskDelegateKind!
    id: ID!
  }

  """任务级 Agent 会话摘要（复用 AgentRun 生命周期记录）。"""
  type TaskAgentSession {
    taskId: ID!
    delegate: TaskDelegate
    """idle / active / waiting_input / completed / failed / cancelled"""
    state: String!
    activeRunId: ID
    latestRun: AgentRunRecord
    runs: [AgentRunRecord!]!
    """最近一次运行的持久化活动流事件（按 seq 升序；用于任务详情侧边栏展示与重放）。"""
    events: [AgentRunEvent!]!
  }

  input RunDelegatedAgentInput {
    taskId: ID!
    extraInstructions: String
  }

  """任务卡。"""
  type Task {
    id: ID!
    title: String!
    notes: String!
    bucket: TaskBucket!
    status: TaskStatus!
    priority: TaskPriority!
    projectId: String
    """归属的 Proposal（聚合总卡片）id；不属于任何提案为 null。"""
    proposalId: ID
    """父任务（关联卡片 / 子卡挂靠的上级卡片）id；顶层卡片为 null。"""
    parentId: ID
    """所属里程碑 id（同项目）；无里程碑为 null。"""
    milestoneId: ID
    """所属周期（Cycle）id（同项目，最多一个）；未加入周期为 null。"""
    cycleId: ID
    """所属交付模块（Module）id 列表（同项目，可多个）；未加入模块为空数组。"""
    moduleIds: [ID!]!
    """所属任务类型（TaskType）id（同项目，最多一个）；未指定为 null。"""
    typeId: ID
    """项目自定义字段值（字段 id → JSON 值）；旧任务/未填为空对象。"""
    customFields: JSON!
    """可选估算值（由项目 estimateSystem 决定格式）；未设置为 null。"""
    estimate: String
    """任务累计工时（分钟，由 Worklog 实时派生；不写入任务本体）。"""
    trackedMinutes: Int!
    """被委派的 Agent / 专家（与 Human 负责人 assigneeId 分离）；未委派为 null。"""
    delegate: TaskDelegate
    """独立验收/审查状态：待验收 / 通过 / 需修改（与任务 status 分离）。"""
    reviewStatus: ReviewStatus!
    """最近一次验收的审查者（Human / Agent）；无验收记录为 null。"""
    reviewedBy: Actor
    """最近一次验收时间（ISO）；无验收记录为 null。"""
    reviewedAt: String
    """最近一次验收关联 commit（如 58fe8b5）；可为 null。"""
    reviewCommit: String
    dueDate: String
    tags: [String!]!
    pinned: Boolean!
    createdAt: String!
    completedAt: String
    team: [TeamRole!]!
    """负责人（User.id）；未分配为 null。"""
    assigneeId: ID
    """创建人 / 上报人（User.id）。"""
    reporterId: ID
    """业务版本号：每次成功更新递增。"""
    version: Int!
    """最近更新时间。"""
    updatedAt: String!
    """当前认领人（有效期内）；过期自动视为 null。"""
    claimedBy: ID
    """认领时间（ISO）。"""
    claimedAt: String
    """前置依赖任务 id 列表。"""
    blockedBy: [ID!]!
    """动态计算的阻塞数：前置依赖中尚未完成的数量。"""
    blockers: Int!
    """任务可见性：workspace 或 private。"""
    visibility: TaskVisibility!
    """private 任务额外可见的用户 id 列表。"""
    visibleUserIds: [ID!]!
    """任务来源（manual / agent / form / webhook / import）。"""
    origin: TaskOrigin!
    """Triage 分诊状态。"""
    triageState: TriageState!
    """Triage 拒绝 / 重复原因。"""
    triageReason: String
    """重复任务指向的主任务 id。"""
    duplicateOf: ID
    """Triage 稍后提醒截止时间（ISO）。"""
    triageSnoozedUntil: String
    """通用任务关系（出向 + 入向）。"""
    relations: [TaskRelation!]!
    """任务卡互动计数（只读派生；不改变任务 version；UI 仅显示 humanClicks）。"""
    engagement: TaskEngagement!
    """未删除的任务评论数量（只读派生；不改变 Task.version）。"""
    commentCount: Int!
    """项目分支溯源（分支任务 / 合并来源 / 回滚标记）；普通任务为 null。"""
    branchMeta: TaskBranchMeta
    """稳定 URI：workingplane://workspace/<workspaceId>/task/<taskId>。"""
    uri: String!
  }

  """任务的项目分支溯源信息。"""
  type TaskBranchMeta {
    """派生自 main 的任务 id；分支新增任务为 null。"""
    originTaskId: ID
    """分支创建时 main 任务的 version。"""
    baseVersion: Int
    """合并进 main 的来源分支项目 id。"""
    mergedFromBranchId: ID
    """来源分支任务 id（main 任务侧溯源）。"""
    mergedFromTaskId: ID
    """合并后对应的 main 任务 id（分支任务侧溯源）。"""
    mergedIntoTaskId: ID
    """最近一次合并对应的 revision id。"""
    mergedRevisionId: ID
    """最近一次回滚记录 id。"""
    rolledBackBy: ID
  }

  """任务垃圾箱条目（软删除的任务卡摘要；保留到期后自动永久清理）。"""
  type TaskTrashEntry {
    """任务 id（原 Task.id）。"""
    id: ID!
    title: String!
    notes: String!
    status: TaskStatus!
    priority: TaskPriority!
    bucket: TaskBucket!
    projectId: String
    tags: [String!]!
    """移入垃圾箱时间（ISO）。"""
    deletedAt: String!
    """到期自动清理时间（ISO；按当前保留天数动态计算）。"""
    expiresAt: String!
    """当前工作区生效的保留天数（1–365）。"""
    retentionDays: Int!
    deletedBy: Actor!
  }

  """工作区垃圾箱保留设置。"""
  type TrashSettings {
    """删除后保留天数（1–365，默认 30）。"""
    retentionDays: Int!
    updatedAt: String!
  }

  """实例账号角色：实例所有者 / 实例管理员 / 普通成员。"""
  enum UserRole {
    instance_owner
    instance_admin
    member
  }

  """工作区成员（对外暴露信息，不含密码）。"""
  type User {
    id: ID!
    username: String!
    name: String!
    createdAt: String!
    """实例角色。"""
    role: UserRole!
    """是否拥有实例管理权限（instance_owner 或 instance_admin）。"""
    isInstanceAdmin: Boolean!
    """账号禁用时间；正常账号为 null。"""
    disabledAt: String
  }

  input RegisterInput {
    username: String!
    password: String!
    name: String
  }

  input LoginInput {
    username: String!
    password: String!
  }

  type AuthPayload {
    user: User!
  }

  """Agent Token 权限范围。"""
  enum AgentScope {
    TASKS_READ
    TASKS_WRITE
    ACTIVITY_READ
    ACTIVITY_WRITE
    WORKSPACE_READ
    WORKSPACE_WRITE
    REPO_READ
  }

  """Agent Service Account（通过 Bearer Token 认证；仅由 Human 管理）。"""
  type Agent {
    id: ID!
    name: String!
    modelId: String
    description: String!
    scopes: [AgentScope!]!
    createdAt: String!
    createdBy: ID!
    """最近一次使用时间（从未使用为 null）。"""
    lastUsedAt: String
    """创建人账号已禁用 / 已离开当前工作区，需要管理者复核吊销。"""
    ownerless: Boolean!
    """项目范围限制：空数组表示不限制。"""
    allowedProjectIds: [ID!]!
    """只读 Token：不能执行写操作。"""
    readOnly: Boolean!
    """月度 token 软上限（null 表示不限；按 Agent Token 触发方归集）。"""
    monthlyTokenBudget: Int
    """月度费用软上限 USD（null 表示不限）。"""
    monthlyCostBudgetUsd: Float
  }

  """创建 Agent Token 的返回；token 仅返回这一次。"""
  type AgentTokenPayload {
    token: String!
    agent: Agent!
  }

  input CreateAgentTokenInput {
    name: String!
    modelId: String
    description: String
    """省略时默认授予全部数据权限范围；显式传入则仅授予列出的范围。"""
    scopes: [AgentScope!]
    """项目范围限制（可选）：仅允许访问列出的项目及其任务。"""
    allowedProjectIds: [ID!]
    """只读 Token：自动收窄为只读 scope，并拒绝写操作与远端 MCP mutation。"""
    readOnly: Boolean
    """月度 token 软上限（可选；达到上限后暂停新运行并通知 owner/admin）。"""
    monthlyTokenBudget: Int
    """月度费用软上限 USD（可选）。"""
    monthlyCostBudgetUsd: Float
  }

  """一次请求中携带的 Team 角色配置。"""
  input TeamRoleInput {
    role: String!
    assignee: String!
    kind: ActorKind = human
    modelId: String
  }

  """创建任务卡的入参：任务卡字段 + 可选的多角色 Team 配置。"""
  input CreateTaskInput {
    title: String!
    notes: String
    bucket: TaskBucket
    priority: TaskPriority
    projectId: String
    """归属的 Proposal id（可选）。"""
    proposalId: ID
    """关联到已有任务卡作为子卡：父任务 id（可选）。"""
    parentId: ID
    """所属里程碑 id（可选）。"""
    milestoneId: ID
    """所属周期（Cycle）id（可选；同项目、最多一个）。"""
    cycleId: ID
    """所属交付模块（Module）id 列表（可选；同项目、可多个）。"""
    moduleIds: [ID!]
    """所属任务类型（TaskType）id（可选；同项目；省略时自动套用项目默认类型）。"""
    typeId: ID
    """项目自定义字段值（字段 id → JSON 值；按项目字段定义校验）。"""
    customFields: JSON
    """可选估算值（按项目 estimateSystem 校验；默认关闭）。"""
    estimate: String
    """被委派的 Agent / 专家（可选；与 Human 负责人分离）。"""
    delegate: TaskDelegateInput
    dueDate: String
    tags: [String!]
    pinned: Boolean
    team: [TeamRoleInput!]
    assigneeId: ID
    blockedBy: [ID!]
    visibility: TaskVisibility
    visibleUserIds: [ID!]
    """任务来源（Agent Token 创建默认 agent；Human 可显式指定 form / import 等）。"""
    origin: TaskOrigin
  }

  """局部更新任务卡的入参；未出现的字段保持不变。"""
  input UpdateTaskInput {
    id: ID!
    title: String
    notes: String
    bucket: TaskBucket
    status: TaskStatus
    priority: TaskPriority
    projectId: String
    """归属的 Proposal id；传 null 可解除归属。"""
    proposalId: ID
    """父任务（关联卡片）id；传 null 可解除关联。"""
    parentId: ID
    """所属里程碑 id；传 null 可解除关联。"""
    milestoneId: ID
    """所属周期（Cycle）id；传 null 可解除周期归属。"""
    cycleId: ID
    """所属交付模块（Module）id 列表；传 [] 可解除全部模块归属。"""
    moduleIds: [ID!]
    """所属任务类型（TaskType）id；传 null 可清除类型。"""
    typeId: ID
    """项目自定义字段值（整体替换；传 {} 可清空）。"""
    customFields: JSON
    """可选估算值；传 null 可清空。"""
    estimate: String
    """被委派的 Agent / 专家；传 null 可取消委派。"""
    delegate: TaskDelegateInput
    dueDate: String
    tags: [String!]
    pinned: Boolean
    team: [TeamRoleInput!]
    assigneeId: ID
    blockedBy: [ID!]
    visibility: TaskVisibility
    visibleUserIds: [ID!]
    """乐观锁期望版本；与当前任务版本不一致时拒绝更新。"""
    expectedVersion: Int
  }

  # —— 协作记录（Activity） ——

  """参与者：Human 或 Agent。"""
  type Actor {
    kind: ActorKind!
    name: String!
    modelId: String
  }

  """备忘录元数据；正文按 id 单独读取。"""
  type Memo {
    id: ID!
    taskId: ID!
    title: String!
    summary: String!
    actor: Actor!
    createdAt: String!
    updatedAt: String!
  }

  """一次提交记录。"""
  type Submission {
    id: ID!
    taskId: ID!
    actor: Actor!
    hash: String!
    machine: String!
    note: String!
    """外部代码关联：PR / MR 链接（仅 http/https）。"""
    prUrl: String
    """外部代码关联：commit 链接（仅 http/https）。"""
    commitUrl: String
    """外部代码关联：分支名。"""
    branch: String
    createdAt: String!
  }

  enum ReviewKind {
    short
    detail
  }

  """评论元数据；正文按 id 单独读取。"""
  type Review {
    id: ID!
    taskId: ID!
    actor: Actor!
    rating: Int!
    kind: ReviewKind!
    summary: String!
    createdAt: String!
  }

  """验收/审查状态：待验收、通过或需修改。"""
  enum ReviewStatus {
    pending
    approved
    changes_requested
  }

  """验收结论：通过或需修改。"""
  enum ReviewConclusion {
    approved
    changes_requested
  }

  """独立审查/验收记录（与普通评论 Review 分离，用于审计证据）。"""
  type TaskAcceptance {
    id: ID!
    taskId: ID!
    conclusion: ReviewConclusion!
    comment: String!
    evidence: String!
    commit: String
    """关联的关键决策证据（KDEC）id 列表；旧记录为空数组。"""
    decisionIds: [ID!]!
    reviewer: Actor!
    createdAt: String!
  }

  """某个任务的全部协作记录。"""
  type TaskActivity {
    memos: [Memo!]!
    submissions: [Submission!]!
    reviews: [Review!]!
    acceptances: [TaskAcceptance!]!
  }

  """任务级评论（与 Memo / Submission / Review / Acceptance 证据类型并存）。"""
  type TaskComment {
    id: ID!
    taskId: ID!
    """父评论 id（仅一层回复：回复根评论时为根评论 id；顶层评论为 null）。"""
    parentCommentId: ID
    authorId: ID!
    authorKind: ActorKind!
    authorName: String!
    """Markdown 正文；软删除后为空字符串。"""
    body: String!
    """结构化提及标识列表（用户名 / Agent id；@ 解析与通知在 P0-1b 接入）。"""
    mentions: [String!]!
    version: Int!
    createdAt: String!
    updatedAt: String!
    deletedAt: String
  }

  """任务评论分页结果（时间正序；仅包含未删除评论）。"""
  type TaskCommentPage {
    comments: [TaskComment!]!
    totalCount: Int!
    nextCursor: String
  }

  """任务评论变更事件（创建 / 更新 / 软删除）。"""
  type TaskCommentChange {
    type: String!
    taskId: ID!
    comment: TaskComment
    at: String!
  }

  input CreateTaskCommentInput {
    taskId: ID!
    parentCommentId: ID
    body: String!
    mentions: [String!]
  }

  input UpdateTaskCommentInput {
    id: ID!
    body: String!
    mentions: [String!]
    expectedVersion: Int
  }

  enum ActivityKind {
    memo
    submission
    review
  }

  input MemoCreateInput {
    taskId: ID!
    title: String!
    body: String!
  }

  input MemoUpdateInput {
    id: ID!
    title: String!
    body: String!
  }

  input SubmissionCreateInput {
    taskId: ID!
    hash: String!
    machine: String!
    note: String!
    """可选外部代码关联：PR / MR 链接（http/https）。"""
    prUrl: String
    """可选外部代码关联：commit 链接（http/https）。"""
    commitUrl: String
    """可选外部代码关联：分支名。"""
    branch: String
  }

  input ReviewCreateInput {
    taskId: ID!
    body: String!
    kind: ReviewKind!
    rating: Int!
  }

  """提交任务验收/审查记录的入参。"""
  input SubmitTaskAcceptanceInput {
    taskId: ID!
    conclusion: ReviewConclusion!
    """审查意见（可选短文本，≤2000 字符）。"""
    comment: String
    """检查项 / 证据（测试结果、diff 链接等，≤5000 字符）。"""
    evidence: String
    """关联 commit / 提交标识（如 58fe8b5，≤120 字符）。"""
    commit: String
    """可选：关联本次验收涉及的关键决策证据（KDEC）id 列表。"""
    decisionIds: [ID!]
  }

  # —— 关键决策证据卡（KDEC）——

  enum KeyDecisionKind {
    decision
    assumption
    uncertainty
    verification
    blocker
    constraint
  }

  enum KeyDecisionUncertaintySource {
    evidence_missing
    ambiguity
    capability_limit
    conflicting_evidence
    policy_constraint
    unknown
  }

  enum KeyDecisionUncertaintyLevel {
    low
    medium
    high
  }

  enum KeyDecisionUncertaintyAction {
    answer
    clarify
    retrieve
    tool
    deliberate
    abstain
    escalate
  }

  enum KeyDecisionEvidenceStrength {
    existence
    support
  }

  enum KeyDecisionVerificationLevel {
    tool_verified
    model_asserted
    human_confirmed
  }

  enum KeyDecisionSemanticLinkConfirmation {
    validator
    reviewer
    human
    unconfirmed
  }

  enum KeyDecisionEvidenceRefKind {
    event
    file_change
    file_slice
    command
    test_result
    approval
    citation
    commit
    task_field
    research
    attachment
    human_input
  }

  enum KeyDecisionSurfacedReason {
    necessity_check
    risk_signal
    constraint
    tradeoff_decision
    human_flag
    unresolved
    low_risk_folded
  }

  enum KeyDecisionHumanVerdict {
    pending
    accepted
    needs_more
    rejected
  }

  enum KeyDecisionImpactReversibility {
    easy
    hard
    irreversible
  }

  enum KeyDecisionImpactBlastRadius {
    low
    medium
    high
  }

  enum KeyDecisionVerificationStatus {
    pending
    passed
    failed
    not_applicable
  }

  enum KeyDecisionVerificationChecker {
    tool
    human
    reviewer
  }

  enum KeyDecisionProvenanceAssertedBy {
    model
    tool
    human
  }

  enum KeyDecisionCrossRoleVerdict {
    confirmed
    conflicted
  }

  """关键决策证据引用（strength / verifiedBy 由服务端锚点判定，客户端不可自封）。"""
  type KeyDecisionEvidenceRef {
    kind: KeyDecisionEvidenceRefKind!
    ref: String!
    label: String!
    excerpt: String
    contentHash: String
    semanticLinkConfirmedBy: KeyDecisionSemanticLinkConfirmation!
    strength: KeyDecisionEvidenceStrength!
    verifiedBy: KeyDecisionVerificationLevel!
    observedAt: String
  }

  type KeyDecisionAlternative {
    option: String!
    rejectedReason: String!
  }

  type KeyDecisionUncertainty {
    source: KeyDecisionUncertaintySource!
    level: KeyDecisionUncertaintyLevel!
    remediable: Boolean!
    action: KeyDecisionUncertaintyAction!
    note: String
  }

  type KeyDecisionImpact {
    reversibility: KeyDecisionImpactReversibility!
    blastRadius: KeyDecisionImpactBlastRadius!
    touches: [String!]!
  }

  type KeyDecisionVerification {
    question: String!
    method: String
    status: KeyDecisionVerificationStatus!
    checkedBy: KeyDecisionVerificationChecker
    checkedAt: String
  }

  type KeyDecisionProvenance {
    assertedBy: KeyDecisionProvenanceAssertedBy!
    generator: String!
    modelId: String
    promptVersion: String
  }

  type KeyDecisionCrossRoleConfirmation {
    role: String!
    runId: ID!
    verdict: KeyDecisionCrossRoleVerdict!
    note: String
  }

  """关键决策证据卡（KDEC）：决策 / 声明 + 证据锚点 + 不确定性 + 验证问题。"""
  type KeyDecisionEvidence {
    id: ID!
    workspaceId: ID!
    taskId: ID!
    runId: ID!
    role: String!
    actorName: String!
    modelId: String
    seqStart: Int
    seqEnd: Int
    kind: KeyDecisionKind!
    title: String!
    claim: String!
    alternatives: [KeyDecisionAlternative!]!
    evidence: [KeyDecisionEvidenceRef!]!
    uncertainty: KeyDecisionUncertainty!
    impact: KeyDecisionImpact!
    verification: KeyDecisionVerification!
    provenance: KeyDecisionProvenance!
    crossRoleConfirmations: [KeyDecisionCrossRoleConfirmation!]!
    surfaced: Boolean!
    surfacedReason: KeyDecisionSurfacedReason
    humanVerdict: KeyDecisionHumanVerdict!
    humanNote: String
    version: Int!
    createdAt: String!
    updatedAt: String!
  }

  input KeyDecisionAlternativeInput {
    option: String!
    rejectedReason: String
  }

  input KeyDecisionEvidenceRefInput {
    kind: KeyDecisionEvidenceRefKind
    ref: String!
    label: String
    excerpt: String
    semanticLinkConfirmedBy: KeyDecisionSemanticLinkConfirmation
  }

  input KeyDecisionUncertaintyInput {
    source: KeyDecisionUncertaintySource
    level: KeyDecisionUncertaintyLevel
    remediable: Boolean
    action: KeyDecisionUncertaintyAction
    note: String
  }

  input KeyDecisionImpactInput {
    reversibility: KeyDecisionImpactReversibility
    blastRadius: KeyDecisionImpactBlastRadius
    touches: [String!]
  }

  input KeyDecisionVerificationInput {
    question: String
    method: String
    status: KeyDecisionVerificationStatus
    checkedBy: KeyDecisionVerificationChecker
    checkedAt: String
  }

  input KeyDecisionProvenanceInput {
    assertedBy: KeyDecisionProvenanceAssertedBy
    generator: String
    modelId: String
    promptVersion: String
  }

  input KeyDecisionCrossRoleConfirmationInput {
    role: String!
    runId: ID!
    verdict: KeyDecisionCrossRoleVerdict!
    note: String
  }

  input CreateDecisionEvidenceInput {
    taskId: ID!
    runId: ID!
    role: String
    actorName: String
    modelId: String
    seqStart: Int
    seqEnd: Int
    kind: KeyDecisionKind
    title: String!
    claim: String!
    alternatives: [KeyDecisionAlternativeInput!]
    evidence: [KeyDecisionEvidenceRefInput!]
    uncertainty: KeyDecisionUncertaintyInput
    impact: KeyDecisionImpactInput
    verification: KeyDecisionVerificationInput
    provenance: KeyDecisionProvenanceInput
    humanVerdict: KeyDecisionHumanVerdict
    humanNote: String
    crossRoleConfirmations: [KeyDecisionCrossRoleConfirmationInput!]
  }

  input UpdateDecisionVerificationInput {
    question: String
    method: String
    status: KeyDecisionVerificationStatus
    checkedBy: KeyDecisionVerificationChecker
    checkedAt: String
  }

  input UpdateDecisionUncertaintyInput {
    source: KeyDecisionUncertaintySource
    level: KeyDecisionUncertaintyLevel
    remediable: Boolean
    action: KeyDecisionUncertaintyAction
    note: String
  }

  input UpdateDecisionEvidenceInput {
    id: ID!
    expectedVersion: Int
    humanVerdict: KeyDecisionHumanVerdict
    humanNote: String
    surfaced: Boolean
    surfacedReason: KeyDecisionSurfacedReason
    verification: UpdateDecisionVerificationInput
    uncertainty: UpdateDecisionUncertaintyInput
    semanticLinkConfirmedBy: KeyDecisionSemanticLinkConfirmation
  }

  # —— 工作区 / 上下文地图 / 研究报告 ——

  type WorkspaceInfo {
    workspaceId: String!
    name: String!
    """稳定 URI：workingplane://workspace/<workspaceId>。"""
    uri: String!
    """对外访问地址（服务端 WORKING_PLANE_PUBLIC_URL；未配置时为 null）。"""
    publicUrl: String
  }

  """工作区摘要（多工作区切换 / 隔离）。"""
  type WorkspaceSummary {
    id: ID!
    name: String!
    isDefault: Boolean!
    ownerId: ID!
    createdAt: String!
    """工作区管理员 user id 列表（不含所有者）。"""
    admins: [ID!]!
    """归档时间；未归档为 null。"""
    archivedAt: String
  }

  """工作区成员角色（可设置的角色；所有者通过转让变更）。"""
  enum WorkspaceMemberRole {
    admin
    member
  }

  input CreateWorkspaceInput {
    name: String!
  }

  """工作区内的 Area（项目分组）。"""
  type Area {
    id: ID!
    name: String!
    createdAt: String!
    """稳定 URI：workingplane://workspace/<workspaceId>/area/<id>。"""
    uri: String!
  }

  """项目类型：main 主线项目 / branch 项目分支。"""
  enum ProjectKind {
    main
    branch
  }

  """项目分支状态。"""
  enum ProjectBranchStatus {
    active
    merge_requested
    merged
    reverted
    abandoned
  }

  """项目版本快照来源。"""
  enum ProjectRevisionSource {
    branch_created
    merge
    rollback
    rebase
    restore_snapshot
    manual_checkpoint
  }

  """分支项目元信息（base revision / 状态 / 用途等）。"""
  type ProjectBranchMeta {
    name: String!
    slug: String!
    baseRevisionId: ID!
    baseRevisionHash: String!
    status: ProjectBranchStatus!
    purpose: String!
    """关联的 Proposal id（从 Proposal 创建分支时记录；合并时回写）。"""
    proposalId: ID
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    mergedRevisionId: ID
    lastMergeId: ID
    revertedAt: String
    reopenedCount: Int!
    previousMergeId: ID
    lastRollbackId: ID
  }

  """项目版本快照（分支创建 / 合并 / 回滚检查点）。"""
  type ProjectRevision {
    id: ID!
    projectId: ID!
    parentRevisionId: ID
    source: ProjectRevisionSource!
    summary: String!
    hash: String!
    createdBy: ID
    createdAt: String!
  }

  """合并请求状态。"""
  enum MergeRequestStatus {
    draft
    open
    approved
    merged
    rejected
    closed
  }

  """回滚模式。"""
  enum RollbackMode {
    revert_merge
    restore_snapshot
    revert_task
    revert_field
  }

  """单个任务字段的三方 diff 值。"""
  type TaskFieldDiff {
    field: String!
    baseValue: JSON
    mainValue: JSON
    branchValue: JSON
  }

  """分支任务在合并请求中的变更摘要。"""
  type MergeTaskChange {
    taskId: ID!
    originTaskId: ID
    title: String!
    fields: [TaskFieldDiff!]!
  }

  """任务字段冲突（base/main/branch 三方值不同）。"""
  type MergeConflict {
    taskId: ID!
    originTaskId: ID
    title: String!
    field: String!
    baseValue: JSON
    mainValue: JSON
    branchValue: JSON
    """是否已通过 resolution 解决。"""
    resolved: Boolean!
    """解决方式：main / branch / manual；未解决为 null。"""
    resolution: String
    """手动解决时提供的值（choice=manual）。"""
    resolutionValue: JSON
  }

  """合并请求 diff。"""
  type MergeDiff {
    addedTasks: [MergeTaskChange!]!
    modifiedTasks: [MergeTaskChange!]!
    removedTasks: [ID!]!
    conflicts: [MergeConflict!]!
  }

  """合并审批记录。"""
  type MergeApproval {
    actorId: ID!
    at: String!
    comment: String!
  }

  """Cherry-pick 选择范围（null 表示全部）。"""
  type MergeSelection {
    addedTaskIds: [ID!]
    """taskId -> 选中字段列表（JSON 对象）；null 表示全部修改任务。"""
    modified: JSON
  }

  input MergeSelectionInput {
    addedTaskIds: [ID!]
    """taskId -> 选中字段列表（JSON 对象）；省略/null 表示全部修改任务。"""
    modified: JSON
  }

  """合并请求（PR 式）。"""
  type MergeRequest {
    id: ID!
    sourceBranchId: ID!
    targetProjectId: ID!
    title: String!
    description: String!
    baseRevisionId: ID!
    targetRevisionId: ID
    status: MergeRequestStatus!
    createdBy: ID!
    reviewers: [ID!]!
    approvals: [MergeApproval!]!
    diff: MergeDiff!
    selection: MergeSelection!
    mergedBy: ID
    mergedAt: String
    rejectedBy: ID
    rejectedAt: String
    rejectReason: String
    version: Int!
    createdAt: String!
    updatedAt: String!
  }

  """项目分支合并记录。"""
  type MergeRecord {
    id: ID!
    sourceBranchId: ID!
    targetProjectId: ID!
    baseRevisionId: ID!
    targetRevisionId: ID
    mergedRevisionId: ID!
    appliedChanges: JSON!
    proposalId: ID
    approvedBy: ID!
    mergedBy: ID!
    mergedAt: String!
    previousMergeId: ID
  }

  """项目分支回滚记录。"""
  type RollbackRecord {
    id: ID!
    targetProjectId: ID!
    targetMergeId: ID!
    targetRevisionId: ID
    mode: RollbackMode!
    inverseChanges: JSON!
    conflicts: JSON!
    forced: Boolean!
    reason: String!
    requestedBy: ID!
    approvedBy: ID!
    appliedBy: ID!
    appliedAt: String!
    resultRevisionId: ID!
  }

  """合并结果。"""
  type MergeProjectBranchResult {
    mergeRequest: MergeRequest!
    mergeRecord: MergeRecord!
    revision: ProjectRevision!
  }

  """回滚结果。"""
  type RollbackProjectMergeResult {
    rollbackRecord: RollbackRecord!
    revision: ProjectRevision!
    branch: Project!
    mergeRequest: MergeRequest
  }

  input CreateMergeRequestInput {
    sourceBranchId: ID!
    title: String
    description: String
    selection: MergeSelectionInput
  }

  input ResolveMergeConflictInput {
    mergeRequestId: ID!
    taskId: ID!
    field: String!
    """解决方式：main / branch / manual。"""
    choice: String!
    """choice=manual 时提供的值（JSON）。"""
    value: JSON
  }

  input RollbackTargetInput {
    taskId: ID!
    fields: [String!]
  }

  input RollbackProjectMergeInput {
    reason: String
    """合并后 main 又被修改时是否强制回滚（记录冲突并恢复合并前值）。"""
    force: Boolean = false
    """回滚模式：revert_merge（默认整次）/ revert_task / revert_field。"""
    mode: RollbackMode = revert_merge
    """局部回滚目标（mode=revert_task/revert_field 时必填）。"""
    targets: [RollbackTargetInput!]
  }

  """Rebase / sync 分支结果。"""
  type RebaseProjectBranchResult {
    branch: Project!
    revision: ProjectRevision!
    appliedTasks: Int!
    appliedFields: Int!
  }

  """分支配置与 main 配置的差异项。"""
  type BranchProjectConfigDiffEntry {
    path: String!
    branchValue: JSON
    mainValue: JSON
  }

  """分支配置对比结果（排除项目身份元信息）。"""
  type BranchProjectConfigDiff {
    sourceBranchId: ID!
    targetProjectId: ID!
    entries: [BranchProjectConfigDiffEntry!]!
  }

  """工作区内的 Project（任务归属容器 / 项目分支）。"""
  type Project {
    id: ID!
    name: String!
    areaId: ID
    description: String!
    """Overview 页签「项目概览文字」的 Markdown 内容（旧数据为空字符串）。"""
    overview: String!
    """项目级可选 Estimate 估算系统（none 表示关闭，默认）。"""
    estimateSystem: EstimateSystem!
    """项目类型：main 或 branch（旧数据默认 main）。"""
    kind: ProjectKind!
    """分支所属 main 项目 id；main 项目为 null。"""
    parentProjectId: ID
    """分支元信息；main 项目为 null。"""
    branch: ProjectBranchMeta
    """OpenCode Go 月度剩余用量快照（Recurring Task 同步；未同步时为 null）。"""
    opencodeUsage: ProjectOpenCodeUsage
    createdAt: String!
    """稳定 URI：workingplane://workspace/<workspaceId>/project/<id>。"""
    uri: String!
  }

  """OpenCode Go 月度剩余用量（项目标题头部 chips 展示）。"""
  type ProjectOpenCodeUsage {
    monthlyRemainingPercent: Int!
    monthlyUsedPercent: Int!
    monthlyStatus: String!
    monthlyResetsAt: String!
    updatedAt: String!
  }

  input CreateProjectInput {
    name: String!
    areaId: ID
    description: String
    estimateSystem: EstimateSystem
  }

  """创建项目分支（从 main 项目签出）。"""
  input CreateProjectBranchInput {
    """main 项目 id。"""
    projectId: ID!
    """分支名称（1–64 字符，同一主项目下唯一 slug）。"""
    name: String!
    """分支用途说明（≤1000 字符）。"""
    purpose: String
    """关联 Proposal id（可选；从 Proposal 创建分支，默认只复制该 Proposal 的任务）。"""
    proposalId: ID
    """是否复制 main 任务（默认 true）；提供 taskIds 时以 taskIds 为准。"""
    copyTasks: Boolean = true
    """只复制指定的 main 任务 id 列表（可选）。"""
    taskIds: [ID!]
  }

  # —— Proposals（把复杂任务聚合成总卡片） ——

  """提案状态。"""
  enum ProposalStatus {
    backlog
    drafting
    active
    done
    archived
  }

  """提案总卡片：只保存目标与状态，完成度由名下任务实时推导。"""
  type Proposal {
    id: ID!
    projectId: ID!
    title: String!
    goal: String!
    status: ProposalStatus!
    """父提案（关联卡片 / 子卡挂靠的上级提案）id；顶层提案为 null。"""
    parentId: ID
    createdAt: String!
    updatedAt: String!
    version: Int!
    """稳定 URI：workingplane://workspace/<workspaceId>/proposal/<proposalId>。"""
    uri: String!
  }

  input CreateProposalInput {
    projectId: ID!
    title: String!
    goal: String
    status: ProposalStatus
    """关联到已有提案作为子卡：父提案 id（可选）。"""
    parentId: ID
  }

  input UpdateProposalInput {
    id: ID!
    title: String
    goal: String
    status: ProposalStatus
    """父提案 id；传 null 可解除关联。"""
    parentId: ID
    """乐观锁期望版本；不一致时拒绝更新。"""
    expectedVersion: Int
  }

  """当前工作区的组织信息（名称 + Area + Project），按工作区数据目录隔离并共享给成员。"""
  type WorkspaceOrganization {
    workspaceId: ID!
    name: String!
    areas: [Area!]!
    projects: [Project!]!
  }

  enum ContextKind {
    task_note
    memo
    review
    research
  }

  type ContextRelatedLink {
    uri: String!
    linkType: String!
    direction: String!
  }

  type ContextLink {
    fromUri: String!
    toUri: String!
    linkType: String!
    origin: String!
    excerpt: String
  }

  type ContextEntry {
    id: ID!
    kind: ContextKind!
    taskId: ID
    title: String!
    summary: String!
    uri: String!
    path: String
    updatedAt: String!
    """该条目的一跳相关链接（出链 / 反链）。"""
    related: [ContextRelatedLink!]!
  }

  type ContextMap {
    version: Int!
    generatedAt: String!
    entries: [ContextEntry!]!
    """工作区链接索引中的关系（可重建）。"""
    links: [ContextLink!]!
  }

  type ResearchReport {
    id: ID!
    title: String!
    summary: String!
    file: String!
    createdAt: String!
    """稳定 URI：workingplane://workspace/<workspaceId>/research/<researchId>。"""
    uri: String!
    """正文读取地址：Research 附件为 /attachments/<id>；旧 Research 报告为 null（用 researchBody(id) 读取）。"""
    bodyUrl: String
  }

  input ResearchCreateInput {
    title: String!
    body: String!
  }

  # —— 项目视图（Stage / README / Git） ——

  type StageFile {
    name: String!
    title: String!
    summary: String!
    updatedAt: String!
    size: Int!
    """稳定 URI：workingplane://workspace/<workspaceId>/stage/<encoded name>。"""
    uri: String!
  }

  type GitCommit {
    hash: String!
    shortHash: String!
    author: String!
    date: String!
    refs: [String!]!
    subject: String!
  }

  type GitWorktree {
    path: String!
    head: String
    branch: String
    bare: Boolean!
    detached: Boolean!
  }

  type GitTree {
    isRepo: Boolean!
    branch: String
    commits: [GitCommit!]!
    worktrees: [GitWorktree!]!
    error: String
  }

  type ReadmeResult {
    exists: Boolean!
    name: String
    body: String!
  }

  # —— 项目附件（GraphQL multipart 上传） ——

  """GraphQL multipart request 的文件标量（graphql-upload）。"""
  scalar Upload

  """附件用途分类：普通附件 / Stage 阶段文档 / Research 研究报告。"""
  enum AttachmentKind {
    general
    stage
    research
  }

  """项目附件元数据。"""
  type Attachment {
    id: ID!
    projectId: ID!
    filename: String!
    mimeType: String!
    size: Int!
    """用途分类；旧数据默认为 general。"""
    kind: AttachmentKind!
    """文档标题（stage / research 取自 Markdown 首个一级标题或文件名）。"""
    title: String!
    """文档摘要（stage / research 自动提取，普通附件为空）。"""
    summary: String!
    """同源浏览 / 内嵌地址：/attachments/<id>。"""
    url: String!
    """强制下载地址：/attachments/<id>?download=1。"""
    downloadUrl: String!
    """当 kind=research 时返回稳定研究 URI：workingplane://workspace/<workspaceId>/research/<id>；其他类型为 null。"""
    researchUri: String
    """稳定附件 URI：workingplane://workspace/<workspaceId>/attachment/<id>。"""
    uri: String!
    """可直接插入 Markdown 文档的片段。"""
    markdown: String!
    createdAt: String!
    uploadedBy: String!
  }

  # —— 项目视图：References 参考资料 / Retro 复盘沉淀 ——

  """参考资料分类：网页文章 / 书籍 / 工具文档 / 竞品案例 / 其他。"""
  enum ReferenceCategory {
    article
    book
    tool
    case
    other
  }

  """参考资料状态：待读 / 在读 / 已读 / 核心参考。"""
  enum ReferenceStatus {
    unread
    reading
    read
    core
  }

  """参考资料网页上下文快照（固定站内 Markdown 内容元数据）。"""
  type ReferenceSnapshot {
    """ready（已抓取）/ failed（抓取失败）。"""
    status: String!
    title: String
    finalUrl: String
    fetchedAt: String!
    bytes: Int!
    hash: String!
    error: String
    """动态拼接的站内固定内容地址：<当前请求 origin>/content/reference/<id>。"""
    contentUrl: String!
  }

  """项目参考资料（外部网页 / 书籍 / 工具链接）。"""
  type ReferenceEntry {
    id: ID!
    projectId: ID!
    """对项目有用的核心内容 / 一句话概括。"""
    content: String!
    """外部地址（仅 http / https）。"""
    url: String!
    category: ReferenceCategory!
    tags: [String!]!
    """用途 / 备注。"""
    note: String!
    status: ReferenceStatus!
    """网页上下文快照；未抓取时为 null。"""
    snapshot: ReferenceSnapshot
    createdAt: String!
    updatedAt: String!
    createdBy: String!
  }

  input CreateReferenceInput {
    projectId: ID!
    content: String!
    url: String!
    category: ReferenceCategory
    tags: [String!]
    note: String
    status: ReferenceStatus
  }

  input UpdateReferenceInput {
    id: ID!
    content: String
    url: String
    category: ReferenceCategory
    tags: [String!]
    note: String
    status: ReferenceStatus
  }

  """复盘类型：踩坑教训 / 最佳实践 / 关键决策 / Human-Agent 协作。"""
  enum RetroKind {
    lesson
    practice
    decision
    collaboration
  }

  """项目复盘沉淀（跨阶段经验 / 教训 / 可复用规则）。"""
  type RetroEntry {
    id: ID!
    projectId: ID!
    """简短标题。"""
    title: String!
    """时间 / 阶段，例如 Stage 12 / v1.2。"""
    phase: String!
    kind: RetroKind!
    """背景与问题。"""
    background: String!
    """根因分析。"""
    cause: String!
    """沉淀结论（可复用的规则 / SOP）。"""
    conclusion: String!
    """关联的 Proposals / Runs / 任务 ID 等。"""
    links: String!
    createdAt: String!
    updatedAt: String!
    createdBy: String!
  }

  input CreateRetroEntryInput {
    projectId: ID!
    title: String!
    phase: String
    kind: RetroKind
    background: String
    cause: String
    conclusion: String!
    links: String
  }

  input UpdateRetroEntryInput {
    id: ID!
    title: String
    phase: String
    kind: RetroKind
    background: String
    cause: String
    conclusion: String
    links: String
  }

  # —— 实时订阅 ——

  enum TaskChangeType {
    CREATED
    UPDATED
    DELETED
    CLAIMED
    RELEASED
  }

  type TaskChange {
    type: TaskChangeType!
    """变更后的任务；DELETED 时为删除前的快照。"""
    task: Task!
  }

  """任务状态变化钩子事件（含认领时自动 todo->doing）。"""
  type TaskStatusChange {
    taskId: ID!
    projectId: ID
    """迁移前状态。"""
    from: TaskStatus!
    """迁移后状态。"""
    to: TaskStatus!
    """语义迁移名：todo->doing / doing->review / review->done / doing->done / review->doing / 等。"""
    transition: String!
    """触发原因：claim（认领自动进入进行中）或 update（显式更新状态）。"""
    reason: String!
    """迁移后的任务完整快照。"""
    task: Task!
    actorKind: ActorKind!
    actorId: ID!
    actorName: String!
    at: String!
  }

  enum ActivityChangeType {
    MEMO_CREATED
    MEMO_UPDATED
    SUBMISSION_CREATED
    REVIEW_CREATED
    ACCEPTANCE_CREATED
    ACTIVITY_DELETED
  }

  type ActivityChange {
    type: ActivityChangeType!
    taskId: ID!
    """该任务变更后的完整协作记录。"""
    activity: TaskActivity!
  }

  # —— 服务端 Agent（Mastra Runtime） ——

  """服务端 Agent 角色（来自 server/agent/config.ts 的集中配置，不含密钥）。"""
  type AgentRoleInfo {
    role: String!
    name: String!
    description: String!
    model: String!
    tools: [String!]!
  }

  """发起 plan Agent 的入参。"""
  input RunPlanAgentInput {
    taskId: ID!
    """可选：在任务上下文之外追加的补充指令。"""
    extraInstructions: String
    """可选：使用 plan 基础角色的工作区专家配置运行。"""
    expertId: ID
  }

  """按角色发起 Agent 运行的入参：taskId 与 projectId 至少提供一个（都提供时按任务运行）。"""
  input RunAgentInput {
    taskId: ID
    """未关联任务卡时，按项目上下文直接对话。"""
    projectId: ID
    """角色：plan / coding / test / reviewer / research。"""
    role: String!
    """可选：在项目 / 任务上下文之外追加的补充指令。"""
    extraInstructions: String
    """可选：使用工作区专家配置运行（专家 baseRole 需与 role 一致）。"""
    expertId: ID
  }

  """多角色 Team 流程串联的入参：taskId 与 projectId 至少提供一个。"""
  input RunTeamPipelineInput {
    taskId: ID
    """未关联任务卡时，按项目上下文直接运行流水线。"""
    projectId: ID
    """可选：显式指定角色顺序；省略时按 Task.team 或默认 plan→coding→test→reviewer。"""
    roles: [String!]
    """可选：追加到每个角色运行的补充指令。"""
    extraInstructions: String
    """可选：使用工作区专家配置运行（指定时角色只能是专家 baseRole）。"""
    expertId: ID
  }

  """一次 Agent 运行的结果。"""
  type AgentRunResult {
    runId: ID!
    taskId: ID!
    role: String!
    """实际使用的模型（Task.team.modelId 覆盖或默认模型）。"""
    model: String!
    text: String!
    durationMs: Int!
    inputTokens: Int
    outputTokens: Int
    """plan / coding / test / research 输出 Memo；reviewer 为 null。"""
    memo: Memo
    """coding 角色写入文件后自动生成的 Submission；其余为 null。"""
    submission: Submission
    """reviewer 角色生成的详细评审；其余为 null。"""
    review: Review
    """本次运行通过 write_file 写入的工作区相对路径。"""
    changedFiles: [String!]!
    """若由重试创建，指向原 runId；否则为 null。"""
    previousRunId: ID
  }

  """多角色 Team 流程串联的结果。"""
  type TeamPipelineResult {
    taskId: ID!
    roles: [String!]!
    runs: [AgentRunResult!]!
  }

  """Agent 运行事件类型（新增事件保持旧 started/delta/completed/failed/cancelled 语义）。"""
  enum AgentRunEventType {
    started
    delta
    completed
    failed
    cancelled
    state_changed
    step_started
    step_finished
    tool_started
    tool_finished
    approval_requested
    approval_resolved
    waiting_input
    waiting_resumed
    steering
    role_changed
    resync
  }

  """Agent 运行兼容状态（旧字段；非终态统一映射 running）。"""
  enum AgentRunStatus {
    running
    completed
    failed
    cancelled
  }

  """Agent 运行统一生命周期状态。"""
  enum AgentLifecycleState {
    queued
    running
    waiting_approval
    waiting_input
    completed
    failed
    cancelled
  }

  """Agent 运行失败分类。"""
  enum AgentFailureCategory {
    model_error
    tool_error
    approval_denied
    timeout
    cancelled
    empty_response
    validation_error
    server_restart
    internal_error
    unknown
  }

  """一次运行状态迁移记录。"""
  type AgentRunTransition {
    """迁移前状态；初始化为 null。"""
    from: AgentLifecycleState
    to: AgentLifecycleState!
    at: String!
    """机器可读原因码（started / completed / model_error / server_restart 等）。"""
    reason: String!
    """system / agent / user。"""
    actor: String!
    detail: String
  }

  """一次运行注入的 Skill 版本引用（不保存 instructions 全文）。"""
  type AgentRunSkillVersion {
    skillId: ID!
    name: String!
    version: Int!
  }

  """一次 Agent 运行的可观测记录（持久化到工作区 agent-runs.json，跨重启保留）。"""
  type AgentRunRecord {
    runId: ID!
    taskId: ID!
    """未关联任务卡（项目对话）时为 null；新记录同时写入 projectId。"""
    projectId: String
    workspaceId: String!
    role: String!
    actorName: String!
    model: String!
    """兼容旧状态字段；精确状态见 lifecycleState。"""
    status: AgentRunStatus!
    """统一生命周期状态。"""
    lifecycleState: AgentLifecycleState!
    """状态迁移历史（按时间追加）。"""
    transitions: [AgentRunTransition!]!
    startedAt: String!
    endedAt: String
    durationMs: Int
    inputTokens: Int
    outputTokens: Int
    totalTokens: Int
    """Mastra Observability trace id（span 树存储在 mastra.db）。"""
    traceId: String
    spanId: String
    """记忆资源：workspace:<workspaceId>。"""
    resourceId: String!
    """记忆线程：workspace:<id>/task:<id>/role:<role>。"""
    threadId: String!
    changedFiles: [String!]!
    """脱敏后的错误信息（旧字段兼容）。"""
    error: String
    """结构化失败分类（成功 / 进行中为 null）。"""
    failureCategory: AgentFailureCategory
    """脱敏后的短错误摘要。"""
    errorSummary: String
    memoId: ID
    submissionId: ID
    reviewId: ID
    """若由重试创建，指向原 runId。"""
    previousRunId: ID
    """若本次运行使用工作区专家配置，记录专家 id；否则 null。"""
    expertId: ID
    """若本次运行使用工作区专家配置，记录专家名称；否则 null。"""
    expertName: String
    """稳定 URI：workingplane://workspace/<workspaceId>/run/<runId>。"""
    uri: String!
    """重试本运行创建的新 runId 列表（升序）。"""
    retriedBy: [ID!]!
    """仅终态运行允许重试。"""
    retryable: Boolean!
    """服务重启时被标记为孤儿运行的时间。"""
    orphanedAt: String
    """运行时生效的角色模板版本。"""
    roleTemplateVersion: String
    """模型来源：task_team / expert / workspace_policy / instance_default。"""
    modelSource: String
    """生效策略快照（JSON 字符串；不含密钥）。"""
    policySnapshot: String
    """若本次运行由 Automation 触发，记录 automation id。"""
    automationId: ID
    """运行时生效的 Agent guidance 来源（workspace / project / none）。"""
    guidanceSource: String
    """运行时生效的 Agent guidance 版本号。"""
    guidanceVersion: Int
    """本次运行加载的外部 MCP connector id 列表。"""
    mcpConnectorIds: [ID!]
    """本次运行注入的 Skill id 列表（按注入顺序）。"""
    skillIds: [ID!]
    """本次运行注入的 Skill 版本引用（不含 instructions 全文）。"""
    skillVersions: [AgentRunSkillVersion!]
    """执行方式：server（服务端 Runtime）或 local（本地 CLI daemon）。"""
    executionMode: String!
    """本地 Runtime id（仅本地运行）。"""
    runtimeId: ID
    runtimeName: String
    cliTool: String
    baseBranch: String
    worktreeBranch: String
    commitHash: String
    pushed: Boolean
    cliVersion: String
  }

  # —— 本地 CLI daemon 与项目仓库绑定（MVP） ——

  type LocalCliToolInfo {
    tool: String!
    version: String
    available: Boolean!
  }

  type LocalRuntime {
    id: ID!
    name: String!
    os: String!
    arch: String!
    tools: [LocalCliToolInfo!]!
    online: Boolean!
    lastHeartbeatAt: String
    createdAt: String!
    activeRunCount: Int!
  }

  type LocalDaemonToken {
    id: ID!
    name: String!
    tokenPrefix: String!
    createdAt: String!
    lastUsedAt: String
    revokedAt: String
  }

  type LocalDaemonTokenCreated {
    token: String!
    tokenInfo: LocalDaemonToken!
  }

  type ProjectRepository {
    projectId: ID!
    repoUrl: String!
    defaultBranch: String!
    localPath: String
    updatedAt: String!
  }

  type LocalRunClaim {
    runId: ID!
    leaseId: ID!
    taskId: ID!
    taskTitle: String!
    projectId: ID
    cliTool: String!
    prompt: String!
    repoUrl: String!
    baseBranch: String!
    worktreeBranch: String!
    localPath: String
    timeoutMs: Int!
  }

  type LocalRuntimeHeartbeatResult {
    ok: Boolean!
    cancelledRunIds: [ID!]!
  }

  type LocalRunSteeringMessage {
    runId: ID!
    messageId: ID!
    message: String!
  }

  type LocalRunCommandsResult {
    cancelledRunIds: [ID!]!
    steeringMessages: [LocalRunSteeringMessage!]!
  }

  input SteerLocalRunInput {
    runId: ID!
    message: String!
  }

  input PollLocalRunCommandsInput {
    runtimeId: ID!
    activeRuns: [LocalActiveRunInput!]!
  }

  type LocalRunEventAppendResult {
    accepted: Int!
    lastSeq: Int!
  }

  type LocalRunCompletionResult {
    run: AgentRunRecord!
    taskId: ID!
    taskStatus: TaskStatus!
    memoId: ID
    submissionId: ID
  }

  type StartLocalRunResult {
    run: AgentRunRecord!
    taskStatus: TaskStatus!
  }

  input LocalCliToolInput {
    tool: String!
    version: String
    available: Boolean
  }

  input RegisterLocalRuntimeInput {
    runtimeId: ID
    name: String!
    os: String!
    arch: String!
    tools: [LocalCliToolInput!]!
  }

  input LocalActiveRunInput {
    runId: ID!
    leaseId: ID!
  }

  input HeartbeatLocalRuntimeInput {
    runtimeId: ID!
    activeRuns: [LocalActiveRunInput!]
  }

  input CreateLocalDaemonTokenInput {
    name: String!
  }

  input SetProjectRepositoryInput {
    projectId: ID!
    repoUrl: String!
    defaultBranch: String
    localPath: String
  }

  input StartLocalRunInput {
    taskId: ID!
    runtimeId: ID!
    cliTool: String!
    extraInstructions: String
  }

  input ClaimLocalRunInput {
    runtimeId: ID!
  }

  input LocalRunEventInput {
    type: String!
    delta: String
    error: String
    message: String
    toolName: String
    activityType: String
    durationMs: Int
    exitCode: Int
    contentHash: String
    stepIndex: Int
    reason: String
  }

  input AppendLocalRunEventsInput {
    runId: ID!
    leaseId: ID!
    events: [LocalRunEventInput!]!
  }

  input LocalRunUsageInput {
    model: String
    inputTokens: Int
    outputTokens: Int
    totalTokens: Int
    cacheReadTokens: Int
    cacheWriteTokens: Int
  }

  input CompleteLocalRunInput {
    runId: ID!
    leaseId: ID!
    output: String!
    changedFiles: [String!]
    branch: String
    commitHash: String
    pushed: Boolean
    cliVersion: String
    worktreePath: String
    durationMs: Int
    gitNote: String
    usage: LocalRunUsageInput
  }

  input FailLocalRunInput {
    runId: ID!
    leaseId: ID!
    error: String
    cancelled: Boolean
    failureCategory: String
  }

  """Mastra Observability trace 中的单个 span 摘要。"""
  type AgentTraceSpan {
    spanId: ID!
    parentSpanId: ID
    name: String!
    spanType: String!
    startedAt: String!
    endedAt: String
    durationMs: Int
    model: String
    provider: String
  }

  """一次运行的 trace（来自 Mastra Observability / libsql span 存储；带上限截断信息）。"""
  type AgentRunTrace {
    runId: ID!
    traceId: String
    spans: [AgentTraceSpan!]!
    """截断前的 span 总数。"""
    totalSpans: Int!
    """spans 是否因 limit 被截断。"""
    truncated: Boolean!
    """本次查询生效的 span 上限。"""
    limit: Int!
  }

  """Agent 活动流语义分类（thought / action / response / elicitation / error）。"""
  enum AgentActivityType {
    thought
    action
    response
    elicitation
    error
  }

  """Agent 流式运行事件（经现有 GraphQL Subscription 通道推送）。"""
  type AgentRunEvent {
    runId: ID!
    taskId: ID!
    role: String!
    type: AgentRunEventType!
    """活动流展示分类（由事件类型推导或显式指定）。"""
    activityType: AgentActivityType!
    """活动流短消息（Needs Input 提示 / 用户回复 / 摘要等）。"""
    message: String
    model: String!
    delta: String
    error: String
    inputTokens: Int
    outputTokens: Int
    durationMs: Int
    """run 内单调递增序号。"""
    seq: Int!
    """是否已持久化（非 delta 事件可重放）。"""
    durable: Boolean!
    """重连补齐窗口不足时置 true（此时 type=resync，客户端应拉取快照）。"""
    resyncRequired: Boolean!
    """step_finished 等事件的步骤序号。"""
    stepIndex: Int
    """run_command 退出码（仅 tool_finished 成功解析时）；供 KDEC support 锚点分类。"""
    exitCode: Int
    """write_file 内容哈希等摘要（仅摘要，不保存正文）；用于证据过期检测。"""
    contentHash: String
    """工具相关事件的工具名。"""
    toolName: String
    """state_changed 等事件的生命周期状态。"""
    lifecycleState: String
    """事件原因码。"""
    reason: String
    createdAt: String!
  }

  """运行列表筛选条件；默认按开始时间倒序。"""
  input AgentRunFilterInput {
    projectId: ID
    taskId: ID
    lifecycleState: AgentLifecycleState
    status: AgentRunStatus
    failureCategory: AgentFailureCategory
    """仅返回非终态运行（queued / running / waiting_*）。"""
    activeOnly: Boolean
    """开始时间下界（ISO，含）。"""
    from: String
    """开始时间上界（ISO，含）。"""
    to: String
  }

  """分页运行列表。"""
  type AgentRunList {
    total: Int!
    limit: Int!
    offset: Int!
    records: [AgentRunRecord!]!
  }

  # —— 模型调用用量账本（Usage Ledger / 成本可观测） ——

  """单次模型调用状态。"""
  enum UsageCallStatus {
    success
    failed
    cancelled
  }

  """用量记录的定价状态：已估算 / 无匹配定价 / 无 token 用量。"""
  enum UsagePricingStatus {
    priced
    unpriced
    no_usage
  }

  """用量聚合维度。"""
  enum UsageDimension {
    project
    task
    role
    model
    provider
  }

  """用量查询筛选条件；from/to 优先于 days；默认最近 30 天，最大 366 天。"""
  input UsageFilterInput {
    """起始时间（ISO；含边界）。"""
    from: String
    """结束时间（ISO；含边界）。"""
    to: String
    """最近 N 天（1–365；仅当未提供 from/to 时生效）。"""
    days: Int
    projectId: ID
    taskId: ID
    role: String
    provider: String
    model: String
    status: UsageCallStatus
    runId: ID
  }

  """一次模型调用的用量账本记录（仅元数据，不含提示词 / 正文 / 密钥）。"""
  type UsageRecord {
    id: ID!
    workspaceId: String!
    projectId: ID
    taskId: ID
    runId: ID!
    role: String!
    actorName: String!
    provider: String!
    model: String!
    status: UsageCallStatus!
    startedAt: String!
    finishedAt: String!
    durationMs: Int!
    inputTokens: Int
    outputTokens: Int
    cacheReadTokens: Int
    cacheWriteTokens: Int
    reasoningTokens: Int
    totalTokens: Int
    usageSource: String!
    pricingStatus: UsagePricingStatus!
    estimatedCostUsd: Float
    currency: String
    pricingVersion: String
    errorSummary: String
    createdAt: String!
  }

  """用量聚合桶。"""
  type UsageBucket {
    calls: Int!
    successCalls: Int!
    failedCalls: Int!
    cancelledCalls: Int!
    durationMs: Int!
    inputTokens: Int!
    outputTokens: Int!
    cacheReadTokens: Int!
    cacheWriteTokens: Int!
    reasoningTokens: Int!
    totalTokens: Int!
    pricedCalls: Int!
    unpricedCalls: Int!
    noUsageCalls: Int!
    estimatedCostUsd: Float!
  }

  """按某个维度分组的一行用量。"""
  type UsageBreakdownRow {
    key: String!
    label: String!
    bucket: UsageBucket!
  }

  """用量汇总：总计 + 五维分组。"""
  type UsageSummary {
    totals: UsageBucket!
    byProject: [UsageBreakdownRow!]!
    byTask: [UsageBreakdownRow!]!
    byRole: [UsageBreakdownRow!]!
    byModel: [UsageBreakdownRow!]!
    byProvider: [UsageBreakdownRow!]!
  }

  """按 UTC 日期聚合的用量点。"""
  type UsageSeriesPoint {
    date: String!
    bucket: UsageBucket!
  }

  type UsageSeries {
    points: [UsageSeriesPoint!]!
  }

  """分页用量调用明细。"""
  type UsageCallPage {
    total: Int!
    limit: Int!
    offset: Int!
    records: [UsageRecord!]!
  }

  """用量账本配置与定价表元信息（不含密钥）。"""
  type UsageMeta {
    pricingVersion: String!
    pricingConfigured: Boolean!
    currency: String!
    retentionDays: Int!
    maxRecords: Int!
  }

  # —— 实例管理（实例所有者 / 实例管理员） ——

  """注册策略：开放注册或关闭注册。"""
  enum RegistrationMode {
    open
    closed
  }

  """模型配置摘要（只读；不暴露任何密钥）。"""
  type ModelConfigSummary {
    source: String!
    configPath: String
    provider: String
    model: String
    apiKeyEnv: String
    apiKeyConfigured: Boolean!
    detail: String!
  }

  """实例概览指标。"""
  type InstanceOverview {
    totalUsers: Int!
    activeUsers: Int!
    disabledUsers: Int!
    instanceOwnerCount: Int!
    totalWorkspaces: Int!
    archivedWorkspaces: Int!
    totalAgentTokens: Int!
    ownerlessAgentTokens: Int!
    totalAgentRuns: Int!
    agentRunsLast24h: Int!
    registration: RegistrationMode!
    autoJoinDefaultWorkspace: Boolean!
    modelConfig: ModelConfigSummary!
  }

  """实例级设置。"""
  type InstanceSettings {
    registration: RegistrationMode!
    autoJoinDefaultWorkspace: Boolean!
  }

  input UpdateInstanceSettingsInput {
    registration: RegistrationMode
    autoJoinDefaultWorkspace: Boolean
  }

  """实例用户列表项（含活动统计与资源计数）。"""
  type InstanceUser {
    id: ID!
    username: String!
    name: String!
    role: UserRole!
    createdAt: String!
    disabledAt: String
    sessionCount: Int!
    lastActiveAt: String
    workspaceCount: Int!
    agentTokenCount: Int!
  }

  """实例工作区列表项（仅元数据）。"""
  type InstanceWorkspace {
    id: ID!
    name: String!
    isDefault: Boolean!
    ownerId: ID!
    ownerName: String
    memberCount: Int!
    adminCount: Int!
    agentTokenCount: Int!
    archivedAt: String
    createdAt: String!
  }

  """实例 Agent Fleet 列表项（跨工作区；不含 Token 哈希）。"""
  type InstanceAgentToken {
    id: ID!
    workspaceId: String!
    workspaceName: String!
    name: String!
    modelId: String
    description: String!
    scopes: [AgentScope!]!
    createdAt: String!
    createdBy: ID!
    createdByName: String!
    lastUsedAt: String
    ownerless: Boolean!
  }

  enum AuditActorKind {
    human
    agent
    system
  }

  """一条实例审计事件。"""
  type AuditEvent {
    id: ID!
    at: String!
    actorId: String
    actorName: String!
    actorKind: AuditActorKind!
    action: String!
    targetType: String!
    targetId: String!
    workspaceId: String
    """所属项目（可空；按项目维度过滤 / 导出）。"""
    projectId: ID
    detail: String
  }

  enum AuditExportFormat {
    csv
    json
  }

  input AuditFilterInput {
    projectId: ID
    action: String
    """Actor id 或名称（忽略大小写包含匹配）。"""
    actor: String
    targetType: String
    targetId: String
    """起始时间：YYYY-MM-DD（UTC 日界）或 ISO 时间。"""
    from: String
    """结束时间：YYYY-MM-DD（UTC 日界，含当天）或 ISO 时间。"""
    to: String
  }

  """敏感数据扫描发现（仅脱敏预览与哈希，不含原始敏感值）。"""
  type SensitiveScanFinding {
    id: ID!
    ruleId: String!
    category: String!
    severity: String!
    description: String!
    sourceKind: String!
    sourceId: ID!
    field: String!
    line: Int!
    redactedPreview: String!
    valueHash: String!
  }

  type SensitiveScanResult {
    scannedAt: String!
    durationMs: Int!
    scannedSources: Int!
    scannedChars: Int!
    findingCount: Int!
    findings: [SensitiveScanFinding!]!
  }

  type SensitiveScanRule {
    id: String!
    category: String!
    severity: String!
    description: String!
  }

  type SensitiveScanAllowlist {
    ruleIds: [String!]!
    valueHashes: [String!]!
  }

  input SensitiveScanAllowlistInput {
    ruleIds: [String!]
    valueHashes: [String!]
  }

  type NotificationPreference {
    emailEnabled: Boolean!
    emailAddress: String
    """0 = 即时发送；>0 = 聚合摘要间隔（分钟，默认 5，最大 60）。"""
    digestMinutes: Int!
    mutedKinds: [String!]!
    """静默时段开始（HH:mm，本地时间）；为空表示未启用。"""
    quietHoursStart: String
    """静默时段结束（HH:mm，本地时间）；为空表示未启用。"""
    quietHoursEnd: String
    updatedAt: String!
  }

  input UpdateNotificationPreferenceInput {
    emailEnabled: Boolean
    emailAddress: String
    digestMinutes: Int
    mutedKinds: [String!]
    quietHoursStart: String
    quietHoursEnd: String
  }

  type AuditForwarder {
    id: ID!
    name: String!
    url: String!
    enabled: Boolean!
    eventPrefixes: [String!]!
    createdAt: String!
    createdBy: ID!
    updatedAt: String!
    lastEventId: ID
    lastEventAt: String
    consecutiveFailures: Int!
    nextAttemptAt: String
    deadLetter: Boolean!
  }

  type AuditForwarderSecretPayload {
    forwarder: AuditForwarder!
    """转发签名 secret（仅创建时返回一次，之后不可查询）。"""
    secret: String!
  }

  type AuditForwardDelivery {
    id: ID!
    forwarderId: ID!
    at: String!
    status: String!
    eventCount: Int!
    statusCode: Int
    error: String
    lastEventId: ID
  }

  input CreateAuditForwarderInput {
    name: String!
    url: String!
    eventPrefixes: [String!]
    enabled: Boolean
  }

  input UpdateAuditForwarderInput {
    id: ID!
    name: String
    url: String
    eventPrefixes: [String!]
    enabled: Boolean
  }

  type InstanceAuditLog {
    events: [AuditEvent!]!
    total: Int!
  }

  # —— 工作区 Agent 策略与运行看板 ——

  input RoleModelInput {
    role: String!
    model: String!
  }

  input RoleStepsInput {
    role: String!
    maxSteps: Int!
  }

  input RoleToolsInput {
    role: String!
    tools: [String!]!
  }

  input WorkspaceAgentPolicyInput {
    """模型 allowlist；空数组表示不额外限制。省略字段保持不变。"""
    allowedModels: [String!]
    """工作区默认模型；null 表示继承实例默认模型。"""
    defaultModel: String
    roleModels: [RoleModelInput!]
    roleMaxSteps: [RoleStepsInput!]
    disabledRoles: [String!]
    approvedTools: [String!]
    perRoleApprovedTools: [RoleToolsInput!]
  }

  type WorkspaceRoleModel {
    role: String!
    model: String!
  }

  type WorkspaceRoleSteps {
    role: String!
    maxSteps: Int!
  }

  type WorkspaceRoleTools {
    role: String!
    tools: [String!]!
  }

  """工作区 Agent 策略（生效值；未保存时返回空策略，exists=false）。"""
  type WorkspaceAgentPolicy {
    exists: Boolean!
    allowedModels: [String!]!
    defaultModel: String
    roleModels: [WorkspaceRoleModel!]!
    roleMaxSteps: [WorkspaceRoleSteps!]!
    disabledRoles: [String!]!
    approvedTools: [String!]!
    perRoleApprovedTools: [WorkspaceRoleTools!]!
    """实例环境变量 WORKING_PLANE_AGENT_APPROVED_TOOLS 放行上限。"""
    instanceApprovedTools: [String!]!
  }

  type AgentStatsBucket {
    runs: Int!
    completed: Int!
    failed: Int!
    cancelled: Int!
    durationMs: Int!
    inputTokens: Int!
    outputTokens: Int!
  }

  type AgentStatsEntry {
    key: String!
    stats: AgentStatsBucket!
  }

  """工作区 Agent 运行看板。"""
  type WorkspaceAgentStats {
    totals: AgentStatsBucket!
    byRole: [AgentStatsEntry!]!
    byModel: [AgentStatsEntry!]!
    byDay: [AgentStatsEntry!]!
    periodDays: Int
    recentRuns: [AgentRunRecord!]!
  }

  # —— 持久化专家 / 助手与助手市场模板 ——

  """专家审批策略（只能沿用或收窄，不能放宽）。"""
  enum ExpertApprovalPolicy {
    inherit
    deny_high_risk
  }

  """专家可见 / 可编辑 / 可使用的成员角色。"""
  enum ExpertWorkspaceRole {
    owner
    admin
    member
  }

  type ExpertPermissions {
    editRoles: [ExpertWorkspaceRole!]!
    useRoles: [ExpertWorkspaceRole!]!
  }

  """工作区持久化专家（Assistant）配置；不含任何密钥字段。"""
  type Expert {
    id: ID!
    """稳定 URI：workingplane://workspace/<workspaceId>/expert/<id>。"""
    uri: String!
    name: String!
    avatar: String!
    description: String!
    """职责 Job（提示词 / 职责说明），仅追加在基础角色安全规则之后。"""
    job: String!
    """基础角色：plan / coding / test / reviewer / research。"""
    baseRole: String!
    """模型覆盖（provider/model）；null 表示跟随默认 / 工作区策略。"""
    model: String
    """推理强度元数据；null 表示跟随默认。"""
    effort: String
    """工具白名单（基础角色内置工具的子集）。"""
    tools: [String!]!
    approvalPolicy: ExpertApprovalPolicy!
    skills: [String!]!
    """绑定的可复用 Skills 库 id 列表（同工作区已启用 Skill）。"""
    skillIds: [ID!]!
    """月度 token 软上限（null 表示不限）。"""
    monthlyTokenBudget: Int
    """月度费用软上限 USD（null 表示不限）。"""
    monthlyCostBudgetUsd: Float
    defaultProjectId: ID
    defaultWorkdir: String
    permissions: ExpertPermissions!
    canCallExpertIds: [ID!]!
    enabled: Boolean!
    templateId: String
    createdBy: String!
    createdAt: String!
    updatedAt: String!
    version: Int!
    """当前请求主体是否可以编辑该专家（仅 Human 工作区成员按权限计算）。"""
    canEdit: Boolean!
    """当前请求主体是否可以使用该专家发起运行。"""
    canUse: Boolean!
  }

  """静态助手市场模板（只读、无网络依赖）。"""
  type ExpertTemplate {
    id: ID!
    name: String!
    description: String!
    category: String!
    icon: String!
    baseRole: String!
    job: String!
    tools: [String!]!
    model: String
    approvalPolicy: ExpertApprovalPolicy!
    skills: [String!]!
    permissions: ExpertPermissions!
    tags: [String!]!
  }

  input ExpertPermissionsInput {
    editRoles: [ExpertWorkspaceRole!]
    useRoles: [ExpertWorkspaceRole!]
  }

  input CreateExpertInput {
    name: String!
    avatar: String
    description: String
    job: String!
    baseRole: String!
    model: String
    effort: String
    tools: [String!]
    approvalPolicy: ExpertApprovalPolicy
    skills: [String!]
    """绑定的可复用 Skills 库 id 列表（同工作区已启用 Skill）。"""
    skillIds: [ID!]
    monthlyTokenBudget: Int
    monthlyCostBudgetUsd: Float
    defaultProjectId: ID
    defaultWorkdir: String
    permissions: ExpertPermissionsInput
    canCallExpertIds: [ID!]
    enabled: Boolean
    templateId: String
  }

  input UpdateExpertInput {
    id: ID!
    expectedVersion: Int
    name: String
    avatar: String
    description: String
    job: String
    baseRole: String
    model: String
    effort: String
    tools: [String!]
    approvalPolicy: ExpertApprovalPolicy
    skills: [String!]
    skillIds: [ID!]
    monthlyTokenBudget: Int
    monthlyCostBudgetUsd: Float
    defaultProjectId: ID
    defaultWorkdir: String
    permissions: ExpertPermissionsInput
    canCallExpertIds: [ID!]
    enabled: Boolean
    templateId: String
  }

  input AddExpertFromTemplateInput {
    templateId: String!
    name: String
    avatar: String
    description: String
    model: String
    effort: String
    enabled: Boolean
  }

  type ExpertModelAvailability {
    model: String!
    available: Boolean!
    reason: String
  }

  # —— Plane P1-3a：可复用 Skills 库 ——

  """工作区可复用 Skill；instructions 为 Markdown 指令，运行时按 Expert 绑定注入。"""
  type Skill {
    id: ID!
    workspaceId: ID!
    """null 表示工作区级 Skill；否则仅对指定项目生效。"""
    projectId: ID
    name: String!
    description: String!
    instructions: String!
    enabled: Boolean!
    version: Int!
    createdBy: String!
    createdAt: String!
    updatedAt: String!
  }

  input CreateSkillInput {
    name: String!
    description: String
    instructions: String!
    projectId: ID
    enabled: Boolean
  }

  input UpdateSkillInput {
    id: ID!
    name: String
    description: String
    instructions: String
    projectId: ID
    enabled: Boolean
    expectedVersion: Int
  }

  # —— Plane P1-4：配置即代码（workingplane.yaml / JSON 导出导入） ——

  enum ConfigConflictPolicy {
    skip
    merge
    overwrite
  }

  """项目配置导出结果：结构化配置 + YAML + JSON 文本（不含敏感字段与运行时任务数据）。"""
  type ProjectConfigExport {
    projectId: ID!
    schemaVersion: Int!
    config: JSON!
    yaml: String!
    json: String!
  }

  type ProjectConfigChange {
    resource: String!
    key: String!
    action: String!
    reason: String
  }

  type ProjectConfigImportResult {
    projectId: ID!
    valid: Boolean!
    applied: Boolean!
    dryRun: Boolean!
    conflictPolicy: ConfigConflictPolicy!
    changes: [ProjectConfigChange!]!
    warnings: [String!]!
    errors: [String!]!
    created: Int!
    updated: Int!
    skipped: Int!
  }

  # —— 专家与工作区长期记忆及规则（Job / Background / Lessons / Done） ——

  """记忆作用域：工作区共享 / 专家私有。"""
  enum MemoryScope {
    workspace
    expert
  }

  """记忆类型：Background / Lessons / Done / 常驻规则。"""
  enum MemoryKind {
    background
    lesson
    done
    rule
  }

  """记忆来源类型。"""
  enum MemorySourceType {
    human
    agent
    task_completed
    review
    system
  }

  type MemoryProvenance {
    sourceType: MemorySourceType!
    sourceActor: Actor!
    sourceTaskId: ID
    sourceRunId: ID
    sourceActivityId: ID
    sourceUri: String
  }

  """一条长期记忆 / 规则（不保存完整会话或密钥）。"""
  type MemoryEntry {
    id: ID!
    scope: MemoryScope!
    expertId: ID
    kind: MemoryKind!
    content: String!
    enabled: Boolean!
    """是否始终注入（rule 强制 true）。"""
    alwaysInject: Boolean!
    provenance: MemoryProvenance!
    createdBy: String!
    createdAt: String!
    updatedAt: String!
    version: Int!
    """当前请求主体是否可编辑 / 停用 / 删除该记忆。"""
    canEdit: Boolean!
    """稳定 URI：workingplane://workspace/<workspaceId>/memory/<id>。"""
    uri: String!
  }

  input MemoryFilterInput {
    scope: MemoryScope
    expertId: ID
    kind: MemoryKind
    enabled: Boolean
    """关键词搜索（中文按 2-gram 匹配，不依赖向量库）。"""
    search: String
    limit: Int
  }

  input MemoryProvenanceInput {
    sourceType: MemorySourceType
    sourceTaskId: ID
    sourceRunId: ID
    sourceActivityId: ID
    sourceUri: String
  }

  input CreateMemoryInput {
    scope: MemoryScope!
    expertId: ID
    kind: MemoryKind!
    content: String!
    enabled: Boolean
    alwaysInject: Boolean
    provenance: MemoryProvenanceInput
  }

  input RememberMemoryInput {
    scope: MemoryScope!
    expertId: ID
    """省略时默认 lesson（受控「记住这条规则 / 教训」入口）。"""
    kind: MemoryKind
    content: String!
    alwaysInject: Boolean
    provenance: MemoryProvenanceInput
  }

  input UpdateMemoryInput {
    id: ID!
    expectedVersion: Int
    content: String
    kind: MemoryKind
    enabled: Boolean
    alwaysInject: Boolean
  }

  # —— 上下文链接、引用与反链（稳定 URI 图） ——

  enum EntityLinkType {
    source
    derived
    relates
    blocks
    mentions
    attached_to
  }

  enum EntityLinkOrigin {
    content
    field
  }

  """Project Branch 元信息（仅当实体属于 / 本身是 branch 项目时返回）。"""
  type ProjectBranchInfo {
    """分支项目 id（Project.id；与 branchId 相同）。"""
    projectId: ID!
    """主线（main）项目 id。"""
    mainProjectId: ID!
    """分支项目 id（语义别名；等价于 projectId）。"""
    branchId: ID!
    """分支名称（例如 feature/Asana）。"""
    name: String!
    """分支 slug。"""
    slug: String!
    """分支状态：active / merge_requested / merged / reverted / abandoned。"""
    status: String!
    """建议对齐的 git 分支名（与分支名称相同）。"""
    gitBranch: String!
  }

  """链接指向 / 来源实体摘要（不可见或不存在时 title/summary 为 null）。"""
  type LinkEntity {
    uri: String!
    kind: String!
    id: String!
    title: String
    summary: String
    exists: Boolean!
    dangling: Boolean!
    webPath: String
    """当前实体所属 / 本身 Project Branch 信息；main 项目实体为 null。"""
    projectBranch: ProjectBranchInfo
  }

  """一条实体间链接（出链 / 反链通用）。"""
  type EntityLink {
    id: ID!
    fromUri: String!
    toUri: String!
    linkType: EntityLinkType!
    origin: EntityLinkOrigin!
    excerpt: String
    source: LinkEntity!
    target: LinkEntity!
  }

  # —— 自定义保存视图（Saved Views） ——

  enum SavedViewScope {
    workspace
    project
  }

  enum SavedViewGroupBy {
    none
    status
    priority
    bucket
    assignee
    project
    proposal
    milestone
    cycle
    module
  }

  enum SavedViewSortBy {
    priority
    status
    dueDate
    createdAt
    updatedAt
    title
  }

  enum SavedViewSortDirection {
    asc
    desc
  }

  enum SavedViewLayout {
    list
    board
  }

  enum TaskViewDueFilter {
    overdue
    today
    week
    none
  }

  """任务视图筛选条件（各字段按 AND 组合）。"""
  type TaskViewFilters {
    statuses: [TaskStatus!]
    priorities: [TaskPriority!]
    buckets: [TaskBucket!]
    assigneeId: String
    projectId: String
    proposalId: String
    milestoneId: String
    cycleId: String
    moduleId: String
    tag: String
    visibility: TaskVisibility
    due: TaskViewDueFilter
    blocked: Boolean
    query: String
  }

  input TaskViewFiltersInput {
    statuses: [TaskStatus!]
    priorities: [TaskPriority!]
    buckets: [TaskBucket!]
    assigneeId: String
    projectId: String
    proposalId: String
    milestoneId: String
    cycleId: String
    moduleId: String
    tag: String
    visibility: TaskVisibility
    due: TaskViewDueFilter
    blocked: Boolean
    query: String
  }

  """自定义保存视图：只存筛选/分组/排序/展示配置，不复制任务数据。"""
  type SavedView {
    id: ID!
    scope: SavedViewScope!
    projectId: ID
    name: String!
    description: String!
    filters: TaskViewFilters!
    groupBy: SavedViewGroupBy!
    sortBy: SavedViewSortBy!
    sortDirection: SavedViewSortDirection!
    layout: SavedViewLayout!
    visibleFields: [String!]!
    isShared: Boolean!
    pinned: Boolean!
    ownerId: ID
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input CreateSavedViewInput {
    scope: SavedViewScope
    projectId: ID
    name: String!
    description: String
    filters: TaskViewFiltersInput
    groupBy: SavedViewGroupBy
    sortBy: SavedViewSortBy
    sortDirection: SavedViewSortDirection
    layout: SavedViewLayout
    visibleFields: [String!]
    isShared: Boolean
    pinned: Boolean
  }

  input UpdateSavedViewInput {
    id: ID!
    name: String
    description: String
    filters: TaskViewFiltersInput
    groupBy: SavedViewGroupBy
    sortBy: SavedViewSortBy
    sortDirection: SavedViewSortDirection
    layout: SavedViewLayout
    visibleFields: [String!]
    isShared: Boolean
    pinned: Boolean
    scope: SavedViewScope
    projectId: ID
    expectedVersion: Int
  }

  # —— 项目里程碑与项目健康更新（Milestones / Project Updates） ——

  enum ProjectHealth {
    on_track
    at_risk
    off_track
  }

  type MilestoneProgress {
    total: Int!
    todo: Int!
    inProgress: Int!
    review: Int!
    done: Int!
    percent: Int!
  }

  type Milestone {
    id: ID!
    projectId: ID!
    title: String!
    description: String!
    targetDate: String
    order: Int!
    createdAt: String!
    updatedAt: String!
    version: Int!
    progress: MilestoneProgress!
  }

  input CreateMilestoneInput {
    projectId: ID!
    title: String!
    description: String
    targetDate: String
    order: Int
  }

  input UpdateMilestoneInput {
    id: ID!
    title: String
    description: String
    targetDate: String
    order: Int
    expectedVersion: Int
  }

  # —— Plane P1-1a：项目周期（Cycle，时间盒） ——

  enum CycleStatus {
    draft
    active
    completed
  }

  """周期进度（由任务实时派生，不存冗余计数）。"""
  type CycleProgress {
    total: Int!
    todo: Int!
    inProgress: Int!
    review: Int!
    done: Int!
    percent: Int!
  }

  """项目级时间盒（Cycle）；一个任务最多属于一个 Cycle 且必须同项目。"""
  type Cycle {
    id: ID!
    projectId: ID!
    title: String!
    description: String!
    startDate: String
    endDate: String
    status: CycleStatus!
    leadId: ID
    version: Int!
    createdAt: String!
    updatedAt: String!
    progress: CycleProgress!
  }

  input CreateCycleInput {
    projectId: ID!
    title: String!
    description: String
    startDate: String
    endDate: String
    leadId: ID
    status: CycleStatus
  }

  input UpdateCycleInput {
    id: ID!
    title: String
    description: String
    startDate: String
    endDate: String
    leadId: ID
    status: CycleStatus
    expectedVersion: Int
  }

  # —— Plane P1-1b：项目交付模块（Module） ——

  enum ModuleStatus {
    planned
    in_progress
    paused
    completed
  }

  """模块进度（由任务实时派生，不存冗余计数）。"""
  type ModuleProgress {
    total: Int!
    todo: Int!
    inProgress: Int!
    review: Int!
    done: Int!
    percent: Int!
  }

  """项目级交付模块（Module）；任务可属于多个 Module 且必须同项目。"""
  type Module {
    id: ID!
    projectId: ID!
    title: String!
    description: String!
    leadId: ID
    memberIds: [ID!]!
    status: ModuleStatus!
    startDate: String
    targetDate: String
    version: Int!
    createdAt: String!
    updatedAt: String!
    progress: ModuleProgress!
  }

  input CreateModuleInput {
    projectId: ID!
    title: String!
    description: String
    leadId: ID
    memberIds: [ID!]
    status: ModuleStatus
    startDate: String
    targetDate: String
  }

  input UpdateModuleInput {
    id: ID!
    title: String
    description: String
    leadId: ID
    memberIds: [ID!]
    status: ModuleStatus
    startDate: String
    targetDate: String
    expectedVersion: Int
  }

  # —— Plane P1-2a：Task Type 与 Project Custom Fields ——

  """任意 JSON 值（用于任务自定义字段值）。"""
  scalar JSON

  """项目级可选 Estimate 估算系统（none 表示关闭）。"""
  enum EstimateSystem {
    none
    points
    categories
    time
  }

  """项目级任务类型（Work item type）。"""
  type TaskType {
    id: ID!
    projectId: ID!
    name: String!
    icon: String!
    color: String!
    isDefault: Boolean!
    version: Int!
    createdAt: String!
    updatedAt: String!
  }

  input CreateTaskTypeInput {
    projectId: ID!
    name: String!
    icon: String
    color: String
    isDefault: Boolean
  }

  input UpdateTaskTypeInput {
    id: ID!
    name: String
    icon: String
    color: String
    isDefault: Boolean
    expectedVersion: Int
  }

  enum CustomFieldType {
    text
    number
    date
    select
    multi_select
    boolean
    member
    url
  }

  """项目级自定义字段定义（Task.customFields 的 schema）。"""
  type ProjectCustomField {
    id: ID!
    projectId: ID!
    name: String!
    type: CustomFieldType!
    options: [String!]!
    required: Boolean!
    defaultValue: JSON
    appliesToTypeIds: [ID!]!
    version: Int!
    createdAt: String!
    updatedAt: String!
  }

  input CreateProjectCustomFieldInput {
    projectId: ID!
    name: String!
    type: CustomFieldType!
    options: [String!]
    required: Boolean
    defaultValue: JSON
    appliesToTypeIds: [ID!]
  }

  input UpdateProjectCustomFieldInput {
    id: ID!
    name: String
    type: CustomFieldType
    options: [String!]
    required: Boolean
    defaultValue: JSON
    appliesToTypeIds: [ID!]
    expectedVersion: Int
  }

  # —— Asana 吸纳 P0-4：Project Templates / Workflow Bundles 画廊 ——

  type ProjectTemplateSummary {
    id: String!
    name: String!
    category: String!
    icon: String!
    description: String!
    highlights: [String!]!
    estimateSystem: String!
    starterTaskCount: Int!
    savedViewCount: Int!
    skillCount: Int!
    workflowSummary: String!
  }

  type ProjectTemplatePreview {
    template: ProjectTemplateSummary!
    package: JSON!
    yaml: String!
    json: String!
  }

  input CreateProjectFromTemplateInput {
    templateId: String!
    name: String
    description: String
    areaId: ID
  }

  type CreateProjectFromTemplateResult {
    project: Project!
    importResult: JSON!
  }

  type ProjectUpdate {
    id: ID!
    projectId: ID!
    health: ProjectHealth!
    body: String!
    authorId: ID
    authorName: String!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input CreateProjectUpdateInput {
    projectId: ID!
    health: ProjectHealth!
    body: String!
  }

  input UpdateProjectUpdateInput {
    id: ID!
    health: ProjectHealth
    body: String
    expectedVersion: Int
  }

  """AI / 确定性聚合生成的项目状态更新草稿（不写入存储，可编辑后发布）。"""
  type ProjectUpdateDraft {
    projectId: ID!
    health: ProjectHealth!
    body: String!
    highlights: [String!]!
    generatedAt: String!
    source: String!
    stats: JSON!
  }

  type ProjectUpdateReminder {
    projectId: ID!
    enabled: Boolean!
    cron: String!
    timezone: String!
    lastReminderKey: String
    lastRemindedAt: String
    updatedAt: String!
  }

  input UpdateProjectUpdateReminderInput {
    projectId: ID!
    enabled: Boolean
    cron: String
    timezone: String
  }

  # —— Project Branch Git 对齐检测 ——

  type GitBranchWorktree {
    path: String!
    branch: String
  }

  type GitBranchAlignment {
    isGitRepo: Boolean!
    repoRoot: String
    projectId: ID!
    targetBranch: String!
    currentBranch: String
    dirty: Boolean!
    branchExists: Boolean!
    defaultBranch: String!
    worktrees: [GitBranchWorktree!]!
    action: String!
    worktreePath: String
    commands: [String!]!
    reason: String!
    error: String
  }

  # —— Asana 吸纳 P1-17：Rules 触发-条件-动作构建器与规则库 ——

  type RuleTrigger {
    event: String!
    fromStatus: String
    toStatus: String
    priority: String
    tag: String
  }
  input RuleTriggerInput {
    event: String!
    fromStatus: String
    toStatus: String
    priority: String
    tag: String
  }
  type RuleCondition {
    statuses: [String!]!
    priorities: [String!]!
    tags: [String!]!
    projectId: ID
    query: String
  }
  input RuleConditionInput {
    statuses: [String!]
    priorities: [String!]
    tags: [String!]
    projectId: ID
    query: String
  }
  type RuleAction {
    type: String!
    value: String
    fieldId: ID
    fieldValue: String
  }
  input RuleActionInput {
    type: String!
    value: String
    fieldId: ID
    fieldValue: String
  }
  type Rule {
    id: ID!
    name: String!
    description: String!
    projectId: ID
    trigger: RuleTrigger!
    conditions: RuleCondition!
    actions: [RuleAction!]!
    enabled: Boolean!
    templateId: ID
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }
  input CreateRuleInput {
    name: String!
    description: String
    projectId: ID
    trigger: RuleTriggerInput!
    conditions: RuleConditionInput
    actions: [RuleActionInput!]!
    enabled: Boolean
    templateId: ID
  }
  input UpdateRuleInput {
    id: ID!
    expectedVersion: Int
    name: String
    description: String
    projectId: ID
    trigger: RuleTriggerInput
    conditions: RuleConditionInput
    actions: [RuleActionInput!]
    enabled: Boolean
  }
  type RuleTemplate {
    id: ID!
    name: String!
    description: String!
    icon: String!
    trigger: RuleTrigger!
    conditions: RuleCondition!
    actions: [RuleAction!]!
  }
  input CreateRuleFromTemplateInput {
    templateId: ID!
    projectId: ID
  }
  type RuleRun {
    id: ID!
    ruleId: ID!
    ruleName: String!
    taskId: ID!
    event: String!
    actionsApplied: Int!
    errors: [String!]!
    summary: String!
    createdAt: String!
  }

  # —— Asana 吸纳 P1-16：Recurring Tasks ——

  type TaskRecurrenceTemplate {
    title: String!
    notes: String!
    projectId: ID
    priority: String!
    tags: [String!]!
    assigneeId: ID
  }

  type TaskRecurrence {
    id: ID!
    name: String!
    cron: String!
    timezone: String!
    frequency: String!
    """触发动作：create_task（创建任务卡）或 sync_opencode_go_usage（同步 OpenCode Go 月度剩余用量到项目标题 chips）。"""
    action: String!
    template: TaskRecurrenceTemplate!
    enabled: Boolean!
    nextRunAt: String
    lastRunAt: String
    lastCreatedTaskId: ID
    """最近一次运行失败原因；成功后为 null。"""
    lastRunError: String
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input TaskRecurrenceTemplateInput {
    title: String!
    notes: String
    projectId: ID
    priority: String
    tags: [String!]
    assigneeId: ID
  }

  input CreateTaskRecurrenceInput {
    name: String
    frequency: String
    cron: String
    timezone: String
    action: String
    template: TaskRecurrenceTemplateInput!
    enabled: Boolean
    startAt: String
  }

  input UpdateTaskRecurrenceInput {
    id: ID!
    expectedVersion: Int
    name: String
    frequency: String
    cron: String
    timezone: String
    action: String
    template: TaskRecurrenceTemplateInput
    enabled: Boolean
    nextRunAt: String
  }

  type RunTaskRecurrenceResult {
    recurrence: TaskRecurrence!
    taskId: ID
    usage: ProjectOpenCodeUsage
    error: String
  }

  # —— Asana 吸纳 P1-15：AI Meetings / 外部捕获入口 ——

  type MeetingSuggestion {
    id: ID!
    title: String!
    notes: String!
    priority: String!
    assigneeHint: String
    sourceLine: String!
  }

  type MeetingCapture {
    id: ID!
    projectId: ID!
    title: String!
    transcript: String!
    suggestions: [MeetingSuggestion!]!
    acceptedSuggestionIds: [ID!]!
    createdTaskIds: [ID!]!
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input ExtractMeetingCaptureInput {
    projectId: ID!
    title: String
    transcript: String!
  }

  input AcceptMeetingSuggestionsInput {
    captureId: ID!
    suggestionIds: [ID!]
  }

  type AcceptMeetingSuggestionsResult {
    capture: MeetingCapture!
    createdTaskIds: [ID!]!
  }

  # —— Asana 吸纳 P1-13：Tables / Records 轻量结构化记录 ——

  type RecordFieldDef {
    id: ID!
    name: String!
    type: String!
    options: [String!]!
    required: Boolean!
  }

  type RecordTable {
    id: ID!
    name: String!
    description: String!
    fields: [RecordFieldDef!]!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  type RecordRow {
    id: ID!
    tableId: ID!
    values: JSON!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input RecordFieldInput {
    id: ID
    name: String!
    type: String
    options: [String!]
    required: Boolean
  }

  input CreateRecordTableInput {
    name: String!
    description: String
    fields: [RecordFieldInput!]!
  }

  input UpdateRecordTableInput {
    id: ID!
    expectedVersion: Int
    name: String
    description: String
    fields: [RecordFieldInput!]
  }

  input CreateRecordInput {
    tableId: ID!
    values: JSON!
  }

  input UpdateRecordInput {
    id: ID!
    values: JSON!
    expectedVersion: Int
  }

  type RecordImportResult {
    imported: Int!
    errors: [String!]!
  }

  # —— Asana 吸纳 P1-12：跨项目依赖 + Timeline / Gantt ——

  type TimelineBar {
    taskId: ID!
    title: String!
    status: String!
    priority: String!
    projectId: ID
    assigneeId: ID
    startDate: String!
    endDate: String!
    dueDate: String
    milestoneId: ID
    isOverdue: Boolean!
    dependencies: [ID!]!
    blockedByOpen: [ID!]!
  }

  type TimelineEdge {
    fromTaskId: ID!
    toTaskId: ID!
    crossProject: Boolean!
  }

  type TimelineMilestone {
    id: ID!
    title: String!
    targetDate: String
    projectId: ID!
    progressPercent: Int!
  }

  type TimelineReport {
    generatedAt: String!
    startDate: String
    endDate: String
    today: String!
    bars: [TimelineBar!]!
    edges: [TimelineEdge!]!
    milestones: [TimelineMilestone!]!
  }

  # —— Asana 吸纳 P1-11：Approvals 任务类型 + Proofing 批注 ——

  enum ApprovalStatus { pending approved rejected changes_requested }
  enum ApprovalDecision { approved rejected changes_requested }

  type ApprovalDecisionRecord {
    id: ID!
    actorId: ID!
    actorName: String!
    decision: ApprovalDecision!
    comment: String!
    createdAt: String!
  }

  type Approval {
    id: ID!
    taskId: ID!
    projectId: ID
    title: String!
    description: String!
    status: ApprovalStatus!
    requestedBy: ID!
    requestedByName: String!
    approverIds: [ID!]!
    dueDate: String
    decisions: [ApprovalDecisionRecord!]!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input RequestTaskApprovalInput {
    taskId: ID!
    title: String
    description: String
    approverIds: [ID!]
    dueDate: String
  }

  type ProofingAnnotation {
    id: ID!
    taskId: ID!
    projectId: ID
    attachmentId: ID!
    page: Int!
    x: Float!
    y: Float!
    width: Float!
    height: Float!
    comment: String!
    authorId: ID!
    authorName: String!
    commentId: ID
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input CreateAttachmentAnnotationInput {
    taskId: ID!
    attachmentId: ID!
    page: Int
    x: Float!
    y: Float!
    width: Float!
    height: Float!
    comment: String!
  }

  input UpdateAttachmentAnnotationInput {
    id: ID!
    expectedVersion: Int
    page: Int
    x: Float
    y: Float
    width: Float
    height: Float
    comment: String
  }

  # —— Asana 吸纳 P1-10：自定义 Reporting Dashboard ——

  type DashboardWidget {
    id: ID!
    title: String!
    type: String!
    metric: String!
    groupBy: String!
    projectId: ID
  }

  type Dashboard {
    id: ID!
    name: String!
    description: String!
    projectId: ID
    widgets: [DashboardWidget!]!
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input DashboardWidgetInput {
    id: ID
    title: String
    type: String
    metric: String
    groupBy: String
    projectId: ID
  }

  input CreateDashboardInput {
    name: String!
    description: String
    projectId: ID
    widgets: [DashboardWidgetInput!]
  }

  input UpdateDashboardInput {
    id: ID!
    expectedVersion: Int
    name: String
    description: String
    projectId: ID
    widgets: [DashboardWidgetInput!]
  }

  type DashboardSeriesPoint {
    label: String!
    value: Float!
  }

  type DashboardWidgetData {
    widgetId: ID!
    title: String!
    type: String!
    metric: String!
    groupBy: String!
    total: Float!
    series: [DashboardSeriesPoint!]!
  }

  type DashboardData {
    generatedAt: String!
    dashboardId: ID!
    name: String!
    widgets: [DashboardWidgetData!]!
  }

  # —— Asana 吸纳 P1-9：Goals / OKR 轻量实体 ——

  enum GoalStatus {
    draft
    active
    paused
    completed
  }

  enum GoalPriority {
    high
    medium
    low
  }

  type KeyResult {
    id: ID!
    title: String!
    current: Float!
    target: Float!
    unit: String!
    percent: Int!
  }

  type Goal {
    id: ID!
    title: String!
    description: String!
    status: GoalStatus!
    priority: GoalPriority!
    ownerId: ID
    periodStart: String
    periodEnd: String
    parentId: ID
    projectIds: [ID!]!
    milestoneIds: [ID!]!
    initiativeIds: [ID!]!
    keyResults: [KeyResult!]!
    progress: Int!
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input KeyResultInput {
    id: ID
    title: String!
    current: Float
    target: Float!
    unit: String
  }

  input CreateGoalInput {
    title: String!
    description: String
    status: GoalStatus
    priority: GoalPriority
    ownerId: ID
    periodStart: String
    periodEnd: String
    parentId: ID
    projectIds: [ID!]
    milestoneIds: [ID!]
    initiativeIds: [ID!]
    keyResults: [KeyResultInput!]
  }

  input UpdateGoalInput {
    id: ID!
    expectedVersion: Int
    title: String
    description: String
    status: GoalStatus
    priority: GoalPriority
    ownerId: ID
    periodStart: String
    periodEnd: String
    parentId: ID
    projectIds: [ID!]
    milestoneIds: [ID!]
    initiativeIds: [ID!]
    keyResults: [KeyResultInput!]
  }

  # —— Asana 吸纳 P1-8：Portfolio / Program 只读组合视图 ——

  type PortfolioProjectSummary {
    projectId: ID!
    name: String!
    areaId: ID
    areaName: String
    kind: String!
    parentProjectId: ID
    health: ProjectHealth
    progressPercent: Int!
    totalTasks: Int!
    doneTasks: Int!
    activeTasks: Int!
    overdueTasks: Int!
    highPriorityTasks: Int!
    milestoneCount: Int!
    milestonesDone: Int!
    trackedMinutes: Int!
    estimateMinutes: Int!
    loadMinutes: Int!
    latestUpdateAt: String
    latestUpdateBody: String
  }

  type PortfolioReport {
    generatedAt: String!
    initiativeId: ID
    projectCount: Int!
    totalTasks: Int!
    doneTasks: Int!
    overdueTasks: Int!
    totalTrackedMinutes: Int!
    totalEstimateMinutes: Int!
    projects: [PortfolioProjectSummary!]!
  }

  # —— Asana 吸纳 P0-3：Workload / Capacity 轻量视图 ——

  enum WorkloadTone {
    ok
    near
    over
  }

  type WorkloadTaskItem {
    taskId: ID!
    title: String!
    status: TaskStatus!
    priority: TaskPriority!
    dueDate: String
    projectId: ID
    estimate: String
    trackedMinutes: Int!
  }

  type WorkloadRow {
    assigneeId: String!
    assigneeName: String!
    taskCount: Int!
    openTaskCount: Int!
    overdueCount: Int!
    dueThisWeek: Int!
    trackedMinutes: Int!
    estimateMinutes: Int!
    loadMinutes: Int!
    capacityMinutes: Int!
    utilizationPercent: Int!
    tone: WorkloadTone!
    tasks: [WorkloadTaskItem!]!
  }

  type WorkloadReport {
    generatedAt: String!
    from: String
    to: String
    totalTrackedMinutes: Int!
    rows: [WorkloadRow!]!
  }

  type WorkloadCapacity {
    defaultWeeklyHours: Float!
    memberWeeklyHours: JSON!
    updatedAt: String!
  }

  input UpdateWorkloadCapacityInput {
    defaultWeeklyHours: Float
    memberWeeklyHours: JSON
  }

  # —— Inbox 通知中心 ——

  enum NotificationKind {
    task_assigned
    task_claimed
    task_status_changed
    task_review_requested
    task_completed
    activity_created
    comment_created
    comment_mention
    agent_run_waiting
    agent_run_completed
    agent_run_failed
    agent_budget_alert
    intake_form_submitted
    project_update_reminder
  }

  enum NotificationPriority {
    high
    normal
    low
  }

  type Notification {
    id: ID!
    userId: ID!
    kind: NotificationKind!
    priority: NotificationPriority!
    title: String!
    summary: String!
    taskId: ID
    activityId: ID
    runId: ID
    projectId: ID
    actorKind: String!
    actorName: String!
    createdAt: String!
    readAt: String
    snoozedUntil: String
    archivedAt: String
    bookmarkedAt: String
  }

  input InboxFilterInput {
    unreadOnly: Boolean
    priority: NotificationPriority
    includeSnoozed: Boolean
    """仅看评论中的 @提及通知（Inbox「提及」视图）。"""
    mentionsOnly: Boolean
    """按通知类型过滤（如 comment_mention / comment_created）。"""
    kind: NotificationKind
    """仅看已收藏通知。"""
    bookmarkedOnly: Boolean
    """仅看已归档通知（默认隐藏已归档）。"""
    archivedOnly: Boolean
    """包含已归档通知。"""
    includeArchived: Boolean
  }

  type InboxChange {
    type: String!
    userId: ID!
    notification: Notification
    unreadCount: Int!
    at: String!
  }

  # —— Plane P0-2a：Webhook v2 出站端点 ——

  """出站 Webhook 端点（secret 脱敏；仅创建 / 轮换响应返回一次明文 secret）。"""
  type WebhookEndpoint {
    id: ID!
    workspaceId: ID!
    name: String!
    url: String!
    """订阅事件列表（dot-notation，如 task.created；支持 prefix.* 与 *）。"""
    events: [String!]!
    """项目范围：空数组表示所有项目。"""
    projectIds: [ID!]!
    """可选任务筛选（复用 TaskViewFilters）；配置后事件 data.task 必须命中，评估失败则跳过该端点。"""
    filters: TaskViewFilters
    enabled: Boolean!
    createdAt: String!
    updatedAt: String!
    createdBy: ID!
    version: Int!
  }

  """Webhook 投递状态：等待重试 / 成功 / 失败（重试耗尽或端点禁用等）。"""
  enum WebhookDeliveryStatus {
    pending
    success
    failed
  }

  """一次 Webhook 投递记录（用于投递日志、重试与手动重放）。"""
  type WebhookDelivery {
    id: ID!
    endpointId: ID!
    eventId: ID!
    event: String!
    status: WebhookDeliveryStatus!
    attempts: Int!
    lastStatusCode: Int
    lastError: String
    nextAttemptAt: String
    createdAt: String!
    completedAt: String
  }

  """Webhook 投递日志分页结果（新 → 旧）。"""
  type WebhookDeliveryPage {
    deliveries: [WebhookDelivery!]!
    totalCount: Int!
    nextCursor: String
  }

  """创建 / 轮换 Webhook secret 的响应（secret 仅本次返回一次）。"""
  type WebhookEndpointSecretPayload {
    endpoint: WebhookEndpoint!
    secret: String!
  }

  """测试 Webhook 端点投递结果。"""
  type WebhookTestResult {
    ok: Boolean!
    statusCode: Int
    error: String
    deliveryId: ID!
    eventId: ID!
    event: String!
    durationMs: Int!
    testedAt: String!
  }

  input CreateWebhookEndpointInput {
    name: String!
    url: String!
    events: [String!]!
    projectIds: [ID!]
    filters: TaskViewFiltersInput
    enabled: Boolean
  }

  # —— Plane P0-3a：只读分享链接（Project / SavedView） ——

  enum ShareLinkResourceKind {
    project
    saved_view
  }

  """只读分享链接（管理端可见 token；公开端点 /share/<token> 不经过 GraphQL 鉴权）。"""
  type ShareLink {
    id: ID!
    workspaceId: ID!
    resourceKind: ShareLinkResourceKind!
    resourceId: ID!
    """高熵随机 token；轮换后旧 token 立即失效。"""
    token: String!
    expiresAt: String
    revokedAt: String
    createdAt: String!
    createdBy: ID!
    lastViewedAt: String
    viewCount: Int!
    """派生字段：未撤销且未过期。"""
    active: Boolean!
  }

  input CreateShareLinkInput {
    resourceKind: ShareLinkResourceKind!
    resourceId: ID!
    expiresAt: String
  }

  input UpdateWebhookEndpointInput {
    id: ID!
    expectedVersion: Int
    name: String
    url: String
    events: [String!]
    projectIds: [ID!]
    filters: TaskViewFiltersInput
    enabled: Boolean
  }

  # —— Plane P2-3a：轻量 Initiative（跨项目战略目标） ——

  enum InitiativeStatus {
    draft
    active
    paused
    completed
  }

  enum InitiativePriority {
    high
    medium
    low
  }

  type Initiative {
    id: ID!
    title: String!
    description: String!
    status: InitiativeStatus!
    priority: InitiativePriority!
    ownerId: ID
    targetDate: String
    projectIds: [ID!]!
    parentId: ID
    version: Int!
    createdAt: String!
    updatedAt: String!
    createdBy: ID!
    """当前主体可见的关联项目。"""
    projects: [Project!]!
  }

  input CreateInitiativeInput {
    title: String!
    description: String
    status: InitiativeStatus
    priority: InitiativePriority
    ownerId: ID
    targetDate: String
    projectIds: [ID!]
    parentId: ID
  }

  input UpdateInitiativeInput {
    id: ID!
    expectedVersion: Int
    title: String
    description: String
    status: InitiativeStatus
    priority: InitiativePriority
    ownerId: ID
    targetDate: String
    projectIds: [ID!]
    parentId: ID
  }

  # —— Plane P1-6a：项目级角色（ProjectMember） ——

  enum ProjectMemberRole {
    admin
    contributor
    commenter
    guest
  }

  """项目成员及项目级角色（工作区 owner/admin 自动继承，无需登记）。"""
  type ProjectMember {
    projectId: ID!
    userId: ID!
    role: ProjectMemberRole!
    createdAt: String!
    createdBy: ID!
    updatedAt: String!
  }

  input SetProjectMemberInput {
    projectId: ID!
    userId: ID!
    role: ProjectMemberRole!
  }

  # —— Plane P1-5a：外部 Intake Form（token / 公开提交端点 / Triage 联动） ——

  enum IntakeFieldType {
    text
    textarea
    email
    select
    checkbox
    number
    file
  }

  type IntakeFieldShowIf {
    fieldKey: String!
    operator: String!
    value: JSON
  }

  input IntakeFieldShowIfInput {
    fieldKey: String!
    operator: String
    value: JSON
  }

  type IntakeFormField {
    key: String!
    label: String!
    type: IntakeFieldType!
    required: Boolean!
    placeholder: String
    options: [String!]!
    maxLength: Int!
    """条件显示（分支逻辑）；null 表示始终显示。"""
    showIf: IntakeFieldShowIf
  }

  input IntakeFormFieldInput {
    key: String!
    label: String!
    type: IntakeFieldType
    required: Boolean
    placeholder: String
    options: [String!]
    maxLength: Int
    showIf: IntakeFieldShowIfInput
  }

  """外部 Intake Form（包含管理端 token；公开端点 /intake/<token> 不经过 GraphQL 鉴权）。"""
  type IntakeForm {
    id: ID!
    workspaceId: ID!
    projectId: ID!
    """高熵随机 token；轮换后旧 token 立即失效。"""
    token: String!
    title: String!
    description: String!
    fields: [IntakeFormField!]!
    """提交成功后展示的确认文案。"""
    confirmationMessage: String!
    """品牌化配置：强调色 / 背景色 / Logo 文案（仅允许安全颜色与文本）。"""
    branding: JSON!
    """是否允许 iframe 嵌入公开表单（控制 CSP frame-ancestors）。"""
    embedEnabled: Boolean!
    """嵌入片段（未开启嵌入时为空字符串）。"""
    embedSnippet: String!
    enabled: Boolean!
    turnstileRequired: Boolean!
    createdAt: String!
    createdBy: ID!
    updatedAt: String!
    version: Int!
    submitCount: Int!
    lastSubmittedAt: String
  }

  input CreateIntakeFormInput {
    projectId: ID!
    title: String!
    description: String
    fields: [IntakeFormFieldInput!]
    confirmationMessage: String
    branding: JSON
    embedEnabled: Boolean
    enabled: Boolean
    turnstileRequired: Boolean
  }

  input UpdateIntakeFormInput {
    id: ID!
    expectedVersion: Int
    projectId: ID
    title: String
    description: String
    fields: [IntakeFormFieldInput!]
    confirmationMessage: String
    branding: JSON
    embedEnabled: Boolean
    enabled: Boolean
    turnstileRequired: Boolean
  }

  # —— Plane P1-5b：轻量 Time Tracking / Worklog ——

  """一条工时记录（关联任务与执行人；Task.trackedMinutes 由其派生）。"""
  type Worklog {
    id: ID!
    workspaceId: ID!
    taskId: ID!
    userId: ID!
    startedAt: String!
    endedAt: String!
    durationMinutes: Int!
    note: String!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  """进行中的计时器（每用户每工作区最多一个）。"""
  type ActiveTimer {
    id: ID!
    workspaceId: ID!
    userId: ID!
    taskId: ID!
    startedAt: String!
    note: String!
  }

  type WorklogUserSummary {
    userId: ID!
    userName: String!
    totalMinutes: Int!
    worklogCount: Int!
  }

  type WorklogTaskSummary {
    taskId: ID!
    taskTitle: String!
    projectId: ID
    totalMinutes: Int!
    worklogCount: Int!
  }

  type WorklogDaySummary {
    date: String!
    totalMinutes: Int!
    worklogCount: Int!
  }

  type WorklogReport {
    totalMinutes: Int!
    worklogCount: Int!
    byUser: [WorklogUserSummary!]!
    byTask: [WorklogTaskSummary!]!
    byDay: [WorklogDaySummary!]!
  }

  input WorklogFilterInput {
    taskId: ID
    userId: ID
    projectId: ID
    from: String
    to: String
  }

  input CreateWorklogInput {
    taskId: ID!
    startedAt: String!
    endedAt: String
    durationMinutes: Int
    note: String
  }

  input UpdateWorklogInput {
    id: ID!
    expectedVersion: Int
    startedAt: String
    endedAt: String
    durationMinutes: Int
    note: String
  }

  input StartTimerInput {
    taskId: ID!
    note: String
  }

  input StopTimerInput {
    note: String
  }

  # —— Linear P1：Triage（分诊） ——

  type TriageRuleConditions {
    origins: [TaskOrigin!]
    priorities: [TaskPriority!]
    tags: [String!]
    keywords: [String!]
    projectId: ID
  }

  input TriageRuleConditionsInput {
    origins: [TaskOrigin!]
    priorities: [TaskPriority!]
    tags: [String!]
    keywords: [String!]
    projectId: ID
  }

  type TriageRuleActions {
    assigneeId: ID
    addTags: [String!]
    priority: TaskPriority
    projectId: ID
    expertId: ID
  }

  input TriageRuleActionsInput {
    assigneeId: ID
    addTags: [String!]
    priority: TaskPriority
    projectId: ID
    expertId: ID
  }

  type TriageRule {
    id: ID!
    name: String!
    description: String!
    enabled: Boolean!
    order: Int!
    conditions: TriageRuleConditions!
    actions: TriageRuleActions!
    createdAt: String!
    updatedAt: String!
    version: Int!
  }

  input CreateTriageRuleInput {
    name: String!
    description: String
    enabled: Boolean
    order: Int
    conditions: TriageRuleConditionsInput
    actions: TriageRuleActionsInput
  }

  input UpdateTriageRuleInput {
    id: ID!
    name: String
    description: String
    enabled: Boolean
    order: Int
    conditions: TriageRuleConditionsInput
    actions: TriageRuleActionsInput
    expectedVersion: Int
  }

  # —— Linear P1：任务关系与工作流设置 ——

  enum TaskRelationType {
    blocking
    blocked_by
    related
    duplicate
  }

  type TaskRelation {
    id: ID!
    taskId: ID!
    relatedTaskId: ID!
    type: TaskRelationType!
    """从当前查询任务视角：outgoing（本任务声明）/ incoming（对方声明）。"""
    direction: String!
    createdBy: ID
    createdAt: String!
  }

  input CreateTaskRelationInput {
    taskId: ID!
    relatedTaskId: ID!
    type: TaskRelationType
  }

  type MergeDuplicateResult {
    duplicate: Task!
    primary: Task!
    relation: TaskRelation!
    movedActivity: Int!
  }

  enum TaskStatusCategory {
    backlog
    todo
    in_progress
    review
    done
    canceled
    duplicate
  }

  type TaskStatusDisplay {
    status: TaskStatus!
    category: TaskStatusCategory!
    label: String!
    color: String!
    order: Int!
  }

  input TaskStatusDisplayInput {
    status: TaskStatus!
    label: String
    color: String
    order: Int
  }

  type ProjectWorkflowSettings {
    projectId: ID!
    triageEnabled: Boolean!
    autoCompleteChildrenOnParentDone: Boolean!
    autoCompleteParentOnAllChildrenDone: Boolean!
    """项目级轻量 Time Tracking 开关（默认关闭）。"""
    timeTrackingEnabled: Boolean!
    statusDisplay: [TaskStatusDisplay!]!
    updatedAt: String!
    version: Int!
  }

  input UpdateProjectWorkflowSettingsInput {
    projectId: ID!
    triageEnabled: Boolean
    autoCompleteChildrenOnParentDone: Boolean
    autoCompleteParentOnAllChildrenDone: Boolean
    timeTrackingEnabled: Boolean
    statusDisplay: [TaskStatusDisplayInput!]
    expectedVersion: Int
  }

  # —— Linear P1：Automations ——

  enum AutomationTriggerType {
    schedule
    task_event
    webhook
  }

  type AutomationTaskEventFilters {
    projectId: ID
    fromStatus: TaskStatus
    toStatus: TaskStatus
    priority: TaskPriority
    tag: String
  }

  input AutomationTaskEventFiltersInput {
    projectId: ID
    fromStatus: TaskStatus
    toStatus: TaskStatus
    priority: TaskPriority
    tag: String
  }

  type AutomationTrigger {
    type: AutomationTriggerType!
    cron: String
    timezone: String
    event: String
    filters: AutomationTaskEventFilters
  }

  input AutomationTriggerInput {
    type: AutomationTriggerType!
    cron: String
    timezone: String
    event: String
    filters: AutomationTaskEventFiltersInput
    """仅 webhook 触发器：共享 secret（至少 8 个字符；不在读取字段中回显）。"""
    secret: String
  }

  type AutomationCapabilities {
    allowedTools: [String!]!
    approvalPolicy: String!
    allowedModels: [String!]!
  }

  input AutomationCapabilitiesInput {
    allowedTools: [String!]
    approvalPolicy: String
    allowedModels: [String!]
  }

  type AutomationAiStep {
    action: String!
    outputTarget: String!
    fieldId: ID
  }

  input AutomationAiStepInput {
    action: String!
    outputTarget: String
    fieldId: ID
  }

  type Automation {
    id: ID!
    name: String!
    description: String!
    projectId: ID
    enabled: Boolean!
    trigger: AutomationTrigger!
    role: String!
    expertId: ID
    instructions: String!
    aiStep: AutomationAiStep
    capabilities: AutomationCapabilities!
    version: Int!
    createdBy: ID!
    createdAt: String!
    updatedAt: String!
    lastRunAt: String
    lastRunId: ID
    lastScheduledFor: String
  }

  input CreateAutomationInput {
    name: String!
    description: String
    projectId: ID
    enabled: Boolean
    trigger: AutomationTriggerInput!
    role: String
    expertId: ID
    instructions: String!
    aiStep: AutomationAiStepInput
    capabilities: AutomationCapabilitiesInput
  }

  input UpdateAutomationInput {
    id: ID!
    name: String
    description: String
    projectId: ID
    enabled: Boolean
    trigger: AutomationTriggerInput
    role: String
    expertId: ID
    instructions: String
    aiStep: AutomationAiStepInput
    capabilities: AutomationCapabilitiesInput
    expectedVersion: Int
  }

  # —— Linear P1：全局搜索与批量操作 ——

  enum SearchKind {
    task
    proposal
    document
    research
    expert
    stage
    run
  }

  type SearchResult {
    kind: SearchKind!
    id: ID!
    title: String!
    subtitle: String!
    uri: String!
    score: Float!
    projectId: ID
  }

  input BatchUpdateTaskPatchInput {
    status: TaskStatus
    priority: TaskPriority
    assigneeId: ID
    projectId: ID
    proposalId: ID
    bucket: TaskBucket
    tags: [String!]
    addTags: [String!]
    removeTags: [String!]
    typeId: ID
    customFields: JSON
    estimate: String
  }

  input TaskVersionInput {
    id: ID!
    version: Int!
  }

  input BatchUpdateTasksInput {
    ids: [ID!]!
    patch: BatchUpdateTaskPatchInput!
    expectedVersions: [TaskVersionInput!]
  }

  type BatchUpdateFailure {
    id: ID!
    error: String!
  }

  type BatchUpdateResult {
    updated: [Task!]!
    failed: [BatchUpdateFailure!]!
  }

  # —— Linear P1：Agent guidance 与 MCP connectors ——

  enum AgentGuidanceScope {
    workspace
    project
  }

  type AgentGuidanceHistoryEntry {
    version: Int!
    body: String!
    updatedBy: String!
    updatedAt: String!
  }

  type AgentGuidanceEntry {
    scope: AgentGuidanceScope!
    projectId: ID
    body: String!
    version: Int!
    updatedBy: String!
    updatedAt: String!
    history: [AgentGuidanceHistoryEntry!]!
  }

  type EffectiveAgentGuidance {
    body: String!
    """workspace / project / none"""
    source: String!
    version: Int
    updatedBy: String
    updatedAt: String
  }

  type AgentGuidance {
    workspace: AgentGuidanceEntry
    project: AgentGuidanceEntry
    effective: EffectiveAgentGuidance!
  }

  input UpdateAgentGuidanceInput {
    scope: AgentGuidanceScope
    projectId: ID
    body: String!
    expectedVersion: Int
  }

  type McpConnector {
    id: ID!
    name: String!
    url: String!
    description: String!
    enabled: Boolean!
    allowedTools: [String!]!
    readOnly: Boolean!
    approvalPolicy: String!
    allowedRoles: [String!]!
    """凭据策略：none（不使用凭据）/ expert（仅 Expert 运行可使用）/ trigger_user（仅 Human 触发可使用）。"""
    credentialPolicy: String!
    """凭据环境变量名（只保存变量名，绝不保存/回显密钥值）。"""
    credentialEnvVar: String
    createdAt: String!
    updatedAt: String!
    version: Int!
    createdBy: ID!
  }

  input CreateMcpConnectorInput {
    name: String!
    url: String!
    description: String
    enabled: Boolean
    allowedTools: [String!]
    readOnly: Boolean
    approvalPolicy: String
    allowedRoles: [String!]
    credentialPolicy: String
    credentialEnvVar: String
  }

  input UpdateMcpConnectorInput {
    id: ID!
    name: String
    url: String
    description: String
    enabled: Boolean
    allowedTools: [String!]
    readOnly: Boolean
    approvalPolicy: String
    allowedRoles: [String!]
    credentialPolicy: String
    credentialEnvVar: String
    expectedVersion: Int
  }

  type McpConnectorTool {
    name: String!
    description: String!
    inputSchema: String!
    readOnlyHint: Boolean
  }

  type McpConnectorDenial {
    name: String!
    reason: String!
  }

  type McpConnectorProbe {
    tools: [McpConnectorTool!]!
    allowed: [String!]!
    denied: [McpConnectorDenial!]!
  }

  # —— Linear P1：Insights ——

  type InsightsStatusCount {
    status: TaskStatus!
    count: Int!
  }

  type InsightsPriorityCount {
    priority: TaskPriority!
    count: Int!
  }

  type InsightsByDelegate {
    key: String!
    label: String!
    kind: String!
    count: Int!
    completed: Int!
    inProgress: Int!
  }

  type InsightsByAssignee {
    key: String!
    count: Int!
    completed: Int!
  }

  type TaskInsights {
    total: Int!
    open: Int!
    inProgress: Int!
    review: Int!
    completed: Int!
    pending: Int!
    blocked: Int!
    overdue: Int!
    completionRate: Float!
    avgLeadTimeHours: Float
    avgCycleTimeHours: Float
    avgReviewWaitHours: Float
    byStatus: [InsightsStatusCount!]!
    byPriority: [InsightsPriorityCount!]!
    byDelegate: [InsightsByDelegate!]!
    byAssignee: [InsightsByAssignee!]!
  }

  # —— Linear P1：Documents 知识库 ——

  enum DocumentScope {
    workspace
    project
  }

  enum DocumentVisibility {
    workspace
    private
  }

  type DocumentComment {
    id: ID!
    authorId: ID!
    authorName: String!
    body: String!
    createdAt: String!
  }

  type Document {
    id: ID!
    scope: DocumentScope!
    projectId: ID
    parentId: ID
    title: String!
    body: String!
    tags: [String!]!
    visibility: DocumentVisibility!
    visibleUserIds: [ID!]!
    templateId: String
    version: Int!
    createdAt: String!
    updatedAt: String!
    createdBy: ID!
    updatedBy: ID!
    """分享 token（受登录与文档权限控制；route: /projects?tab=documents&document= 或 documentByShareToken）。"""
    shareToken: String!
    """公开只读分享 token（匿名 GET /doc/<token>；null 表示未开启）。"""
    publicShareToken: String
    publicShareCreatedAt: String
    publicShareCreatedBy: ID
    publicShareViewCount: Int!
    publicShareLastViewedAt: String
    """稳定 URI：workingplane://workspace/<workspaceId>/document/<id>。"""
    uri: String!
    comments: [DocumentComment!]!
  }

  type DocumentVersion {
    documentId: ID!
    version: Int!
    title: String!
    body: String!
    updatedBy: String!
    updatedAt: String!
  }

  """文档版本 diff 单行（oldLine/newLine 为对应版本行号，null 表示新增/删除侧无行号）。"""
  type DocumentDiffLine {
    type: String!
    oldLine: Int
    newLine: Int
    text: String!
  }

  type DocumentDiff {
    documentId: ID!
    fromVersion: Int!
    toVersion: Int!
    additions: Int!
    deletions: Int!
    unchanged: Int!
    lines: [DocumentDiffLine!]!
  }

  enum DocumentExportFormat {
    markdown
    html
  }

  type DocumentExport {
    documentId: ID!
    format: DocumentExportFormat!
    filename: String!
    contentType: String!
    content: String!
  }

  type DocumentTemplate {
    id: ID!
    name: String!
    description: String!
    title: String!
    body: String!
  }

  input CreateDocumentInput {
    scope: DocumentScope
    projectId: ID
    parentId: ID
    title: String!
    body: String
    tags: [String!]
    visibility: DocumentVisibility
    visibleUserIds: [ID!]
    templateId: String
  }

  input UpdateDocumentInput {
    id: ID!
    title: String
    body: String
    tags: [String!]
    parentId: ID
    visibility: DocumentVisibility
    visibleUserIds: [ID!]
    expectedVersion: Int
  }

  # —— RAG 知识检索（LightRAG）——

  """RAG 引用：回答依据 + 可追溯的 workingplane:// 来源 URI。"""
  type RagCitation {
    referenceId: String!
    uri: String!
    kind: String!
    id: String!
    title: String!
    snippet: String
    projectId: ID
  }

  type RagSearchResult {
    query: String!
    answer: String!
    citations: [RagCitation!]!
    mode: String!
    """是否实际使用了 LightRAG；false 表示回退到本地关键词检索。"""
    usedLightRag: Boolean!
    fallbackReason: String
    responseTimeMs: Int
  }

  """RAG 索引登记项（工作区共享知识源 → LightRAG 文件映射）。"""
  type RagIndexEntry {
    sourceUri: String!
    kind: String!
    sourceId: String!
    projectId: ID
    title: String!
    fileSource: String!
    status: String!
    error: String
    lightragDocId: ID
    trackId: String
    indexedAt: String
    updatedAt: String!
  }

  type RagStatus {
    enabled: Boolean!
    available: Boolean!
    reason: String
    baseUrl: String
    lastSyncAt: String
    total: Int!
    indexed: Int!
    pending: Int!
    failed: Int!
    entries: [RagIndexEntry!]!
  }

  type RagSyncResult {
    total: Int!
    indexed: Int!
    queued: Int!
    failed: Int!
    removed: Int!
    unchanged: Int!
    lastSyncAt: String!
  }

  # —— Linear P1：Review 队列 ——

  enum ReviewQueueState {
    pending_human
    agent_reviewing
    approved
    changes_requested
  }

  input ReviewQueueFilterInput {
    state: ReviewQueueState
    projectId: ID
  }

  type ReviewCodeLinks {
    submissionId: ID!
    prUrl: String
    commitUrl: String
    branch: String
    createdAt: String!
  }

  type ReviewQueueItem {
    task: Task!
    state: ReviewQueueState!
    latestSubmission: Submission
    codeLinks: ReviewCodeLinks
    reviewCount: Int!
    lastReviewAt: String
    lastReviewer: Actor
    activeRunId: ID
  }

  type Subscription {
    """Agent 运行流式事件；只接收指定任务的事件（需 TASKS_READ 且任务可见）。
    传 runId + afterSeq 时先重放该 run 序号大于 afterSeq 的持久化事件（delta 不重放），
    历史窗口不足则先发 type=resync / resyncRequired=true 控制事件。"""
    agentRunEvent(taskId: ID!, runId: ID, afterSeq: Int): AgentRunEvent!
    """任务创建 / 更新 / 删除 / 认领 / 释放事件（需登录）。"""
    taskChanged: TaskChange!
    """任务状态变化钩子：订阅 todo->doing 等状态迁移；可按项目 / from / to / reason 过滤。"""
    taskStatusChanged(
      projectId: ID
      from: TaskStatus
      to: TaskStatus
      reason: String
    ): TaskStatusChange!
    """协作记录变更事件（需登录）；传入 taskId 时只接收该任务的事件。"""
    activityChanged(taskId: ID): ActivityChange!
    """任务评论变更事件（需 ACTIVITY_READ；仅向任务可见者推送）；可按 taskId 过滤。"""
    taskCommentChanged(taskId: ID): TaskCommentChange!
    """当前工作区 Area / Project 组织信息变更事件。"""
    workspaceOrgChanged: WorkspaceOrganization!
    """任务卡互动计数变化（需 TASKS_READ；private 任务仅向可见者推送）；可按 taskId 过滤。"""
    taskEngagementChanged(taskId: ID): TaskEngagementChange!
    """当前登录用户 Inbox 通知变化（创建 / 已读 / snooze / 全部已读）。"""
    inboxChanged: InboxChange!
  }

  type Query {
    """当前登录用户；未登录返回 null。"""
    me: User
    """当前工作区的成员列表（需登录）。"""
    users: [User!]!
    """当前工作区的 Agent 列表（仅 Human 登录用户可管理）。"""
    agents: [Agent!]!
    """按条件列出任务；view 过滤与界面共用规则。"""
    tasks(status: TaskStatus, bucket: TaskBucket, view: String, today: String): [Task!]!
    """按 id 读取单个任务。"""
    task(id: ID!): Task
    """垃圾箱中的任务卡（按删除时间倒序；遵守任务可见性；到期条目会先自动清理）。"""
    trashTasks: [TaskTrashEntry!]!
    """工作区垃圾箱保留设置（默认 30 天）。"""
    trashSettings: TrashSettings!
    """生成面向编码 Agent 的结构化任务 prompt（Markdown；遵守 canViewTask 与预算截断；需 TASKS_READ）。"""
    taskAgentPrompt(taskId: ID!, maxChars: Int): String!
    """读取某个任务的全部协作记录。"""
    activity(taskId: ID!): TaskActivity!
    """分页读取某任务的任务级评论（时间正序，仅未删除；需 ACTIVITY_READ + 任务可见）。"""
    taskComments(taskId: ID!, limit: Int, cursor: String): TaskCommentPage!
    """读取某个任务的审查/验收记录（独立于普通评论；需 ACTIVITY_READ + 任务可见）。"""
    taskAcceptances(taskId: ID!): [TaskAcceptance!]!
    """读取任务的关键决策证据卡（需 ACTIVITY_READ + 任务可见）。"""
    taskDecisionEvidence(taskId: ID!): [KeyDecisionEvidence!]!
    """读取某次运行的关键决策证据卡（需 ACTIVITY_READ + 运行可见）。"""
    runDecisionEvidence(runId: ID!): [KeyDecisionEvidence!]!
    """读取备忘录正文。"""
    memoBody(id: ID!): String!
    """读取评论正文。"""
    reviewBody(id: ID!): String!
    """当前工作区信息。"""
    workspace: WorkspaceInfo!
    """当前用户可访问的工作区列表（多工作区隔离；默认排除已归档）。"""
    myWorkspaces(includeArchived: Boolean): [WorkspaceSummary!]!
    """当前工作区的 Area / Project 组织信息。"""
    workspaceOrg: WorkspaceOrganization!
    """导出项目配置包（workingplane.yaml / JSON；不含敏感字段与运行时任务数据；需 WORKSPACE_READ + 项目可见）。"""
    exportProjectConfig(projectId: ID!): ProjectConfigExport!
    """重建并返回上下文地图。"""
    contextMap: ContextMap!
    """全部研究报告（按时间倒序）。"""
    researchReports: [ResearchReport!]!
    """按 id 读取研究报告元数据（兼容 Research 附件与旧 Research 报告）；不存在返回 null。"""
    researchReport(id: ID!): ResearchReport
    """读取研究报告正文。"""
    researchBody(id: ID!): String!
    """Stage 文档目录（.agentworkingplane/Stage）中的 Markdown 文档。"""
    stages: [StageFile!]!
    """读取一份 Stage 文档正文。"""
    stageBody(name: String!): String!
    """工作区仓库的提交与 worktree。"""
    gitTree: GitTree!
    """工作区根目录 README。"""
    readme: ReadmeResult!
    """项目附件列表；projectId / kind 为空时不过滤（按上传时间倒序）。"""
    attachments(projectId: ID, kind: AttachmentKind): [Attachment!]!
    """项目参考资料列表；可按 projectId 过滤，按更新时间倒序。"""
    referenceEntries(projectId: ID): [ReferenceEntry!]!
    """项目复盘沉淀列表；可按 projectId 过滤，按更新时间倒序。"""
    retroEntries(projectId: ID): [RetroEntry!]!
    """提案列表；可按 projectId 过滤，按状态优先级与更新时间排序。"""
    proposals(projectId: ID): [Proposal!]!
    """按 id 读取单个提案；不存在返回 null。"""
    proposal(id: ID!): Proposal
    """main 项目下的项目分支列表（需项目可见；Agent Token 按 allowedProjectIds 过滤）。"""
    projectBranches(projectId: ID!): [Project!]!
    """项目的版本快照列表（新 → 旧；需项目可见）。"""
    projectRevisions(projectId: ID!): [ProjectRevision!]!
    """合并请求列表（target 或 source 为指定项目，按更新时间倒序；需项目可见）。"""
    mergeRequests(projectId: ID!): [MergeRequest!]!
    """按 id 读取合并请求（需 source 或 target 项目可见）。"""
    mergeRequest(id: ID!): MergeRequest
    """合并记录列表（target 项目，按合并时间倒序；需项目可见）。"""
    mergeRecords(projectId: ID!): [MergeRecord!]!
    """回滚记录列表（target 项目，按应用时间倒序；需项目可见）。"""
    rollbackRecords(projectId: ID!): [RollbackRecord!]!
    """预览分支相对 main 的完整 diff（创建 MR 前的分支对比视图；需分支可见）。"""
    projectBranchDiff(branchId: ID!): MergeDiff!
    """对比分支与 main 的项目配置（工作流/guidance/视图/规则/自动化/专家/Skill；需分支与 main 可见）。"""
    compareBranchProjectConfig(sourceBranchId: ID!): BranchProjectConfigDiff!
    """服务端 Agent 角色列表与当前模型配置（不含密钥）。"""
    agentRoles: [AgentRoleInfo!]!
    """Agent 运行记录（token / 耗时 / traceId / 记忆键）；可按 taskId 过滤，默认最近 20 条。"""
    agentRuns(taskId: ID, limit: Int): [AgentRunRecord!]!
    """按 id 读取单次运行详情（生命周期 / 迁移历史 / 失败分类 / 重试关系）；不可见或不存在返回 null。"""
    agentRun(runId: ID!): AgentRunRecord
    """运行列表（按项目 / 任务 / 生命周期状态 / 失败分类 / 活动项 / 时间范围筛选并分页）。"""
    agentRunList(filter: AgentRunFilterInput, limit: Int, offset: Int): AgentRunList!
    """读取一次运行的 Mastra Observability trace（span 树，limit 截断）；运行不存在返回 null。"""
    agentRunTrace(runId: ID!, limit: Int): AgentRunTrace
    """读取一次运行的持久化活动流事件（按 seq 升序；afterSeq 用于增量/重放补齐）。"""
    agentRunEvents(runId: ID!, afterSeq: Int): [AgentRunEvent!]!
    """本地 CLI Runtime 列表（在线状态 / 可用 CLI / 活动运行数）。"""
    localRuntimes: [LocalRuntime!]!
    """本地 daemon 专用 Token 列表（仅工作区所有者 / 管理员）。"""
    localDaemonTokens: [LocalDaemonToken!]!
    """全部项目仓库绑定（需 TASKS_READ）。"""
    projectRepositories: [ProjectRepository!]!
    """单个项目仓库绑定（需项目可见）。"""
    projectRepository(projectId: ID!): ProjectRepository
    """当前工作区可见的专家列表（Human 按角色可见性过滤；Agent Token 需 TASKS_READ）。"""
    experts: [Expert!]!
    """按 id 读取单个专家；不可见或不存在返回 null。"""
    expert(id: ID!): Expert
    """静态助手市场模板列表。"""
    expertTemplates: [ExpertTemplate!]!
    """工作区 Skills 库列表（传入 projectId 时返回工作区级 + 该项目适用的 Skills；需 TASKS_READ）。"""
    skills(projectId: ID): [Skill!]!
    """按 id 读取 Skill（需 TASKS_READ）。"""
    skill(id: ID!): Skill
    """静态检查模型标识是否可用（规则 + 工作区 allowlist，不发起计费调用）。"""
    checkExpertModel(model: String!): ExpertModelAvailability!
    """当前主体可见的长期记忆列表（工作区共享 + 可见专家私有；遵守 private 任务来源可见性）。"""
    memories(filter: MemoryFilterInput): [MemoryEntry!]!
    """按 id 读取单条长期记忆；不可见或不存在返回 null。"""
    memory(id: ID!): MemoryEntry
    """查询实体出链（uc/uri 或 kind+id；按当前主体可见性过滤，目标不可见则不返回）。"""
    entityLinks(uri: String, kind: String, id: ID, linkType: EntityLinkType): [EntityLink!]!
    """查询实体反链（uc/uri 或 kind+id；来源不可见则不返回）。"""
    entityBacklinks(uri: String, kind: String, id: ID, linkType: EntityLinkType): [EntityLink!]!
    """解析实体 URI 为可见摘要（不可见或不存在返回 null；跨工作区 URI 返回 BAD_USER_INPUT）。"""
    resolveEntity(uri: String!): LinkEntity
    """实例概览指标（仅实例所有者 / 管理员）。"""
    instanceOverview: InstanceOverview!
    """实例全部账号（仅实例所有者 / 管理员）。"""
    instanceUsers: [InstanceUser!]!
    """实例全部工作区元数据（仅实例所有者 / 管理员；不读取工作区内容）。"""
    instanceWorkspaces: [InstanceWorkspace!]!
    """实例 Agent Fleet（跨工作区 Token 元数据；仅实例所有者 / 管理员）。"""
    instanceAgentTokens: [InstanceAgentToken!]!
    """实例审计日志（仅实例所有者 / 管理员；按时间倒序分页）。"""
    instanceAuditLog(action: String, workspaceId: ID, projectId: ID, actor: String, targetType: String, targetId: String, from: String, to: String, limit: Int, offset: Int): InstanceAuditLog!
    """实例设置（仅实例所有者 / 管理员）。"""
    instanceSettings: InstanceSettings!
    """当前工作区 Agent 策略（工作区所有者 / 管理员或实例管理员）。"""
    workspaceAgentPolicy: WorkspaceAgentPolicy!
    """当前工作区 Agent 运行统计与最近运行（工作区所有者 / 管理员或实例管理员）。"""
    workspaceAgentStats(days: Int): WorkspaceAgentStats!
    """当前工作区审计日志（工作区所有者 / 管理员或实例管理员；支持 action / projectId / actor / targetType / targetId / 时间范围；读取本身写审计）。"""
    workspaceAuditLog(action: String, projectId: ID, actor: String, targetType: String, targetId: String, from: String, to: String, limit: Int, offset: Int): InstanceAuditLog!
    """导出审计日志（csv / json；仅工作区所有者 / 管理员；敏感字段脱敏；导出本身写审计）。"""
    exportAuditLog(format: AuditExportFormat!, filter: AuditFilterInput): String!
    """读取最近一次敏感数据只读扫描结果（仅工作区所有者 / 管理员；脱敏预览）。"""
    sensitiveScanResult: SensitiveScanResult
    """敏感数据扫描规则列表。"""
    sensitiveScanRules: [SensitiveScanRule!]!
    """敏感数据扫描 allowlist（规则 id / 值哈希）。"""
    sensitiveScanAllowlist: SensitiveScanAllowlist!
    """审计日志外部转发配置列表（仅 Human 工作区所有者 / 管理员；secret 不回显）。"""
    auditForwarders: [AuditForwarder!]!
    """审计日志外部转发投递日志（新 → 旧；仅 Human 工作区所有者 / 管理员）。"""
    auditForwardDeliveries(forwarderId: ID, limit: Int): [AuditForwardDelivery!]!
    """当前登录用户的邮件通知偏好（默认 email 关闭；仅本人）。"""
    notificationPreferences: NotificationPreference!
    """Initiative 列表（仅返回至少含一个可见项目、或无项目且非 guest 作用域的项）。"""
    initiatives: [Initiative!]!
    """按 id 读取 Initiative。"""
    initiative(id: ID!): Initiative
    """模型调用用量汇总与分维度统计（需 TASKS_READ；遵守工作区与 private 任务可见性）。"""
    usageSummary(filter: UsageFilterInput): UsageSummary!
    """按指定维度聚合模型调用用量（需 TASKS_READ）。"""
    usageBreakdown(filter: UsageFilterInput, dimension: UsageDimension!): [UsageBreakdownRow!]!
    """按 UTC 日期聚合用量趋势（需 TASKS_READ）。"""
    usageSeries(filter: UsageFilterInput): UsageSeries!
    """分页查询模型调用明细（新→旧；需 TASKS_READ）。"""
    usageCalls(filter: UsageFilterInput, limit: Int, offset: Int): UsageCallPage!
    """导出当前筛选条件下的用量明细 CSV（需 TASKS_READ）。"""
    exportUsageCsv(filter: UsageFilterInput): String!
    """当前主体可见的保存视图（共享视图 + 自己的个人视图）；可按 projectId 过滤。"""
    savedViews(projectId: ID): [SavedView!]!
    """按 id 读取保存视图；不可见或不存在返回 null。"""
    savedView(id: ID!): SavedView
    """项目的里程碑列表（含实时进度；按 order 升序）。"""
    projectMilestones(projectId: ID!): [Milestone!]!
    """项目周期（Cycle）列表（含实时进度；遵守项目可见性）。"""
    projectCycles(projectId: ID!): [Cycle!]!
    """按 id 读取周期（含实时进度；遵守项目可见性）。"""
    cycle(id: ID!): Cycle
    """项目交付模块（Module）列表（含实时进度；遵守项目可见性）。"""
    projectModules(projectId: ID!): [Module!]!
    """按 id 读取交付模块（含实时进度；遵守项目可见性）。"""
    module(id: ID!): Module
    """项目任务类型（TaskType）列表（默认类型排前；遵守项目可见性）。"""
    projectTaskTypes(projectId: ID!): [TaskType!]!
    """按 id 读取任务类型（遵守项目可见性）。"""
    taskType(id: ID!): TaskType
    """项目自定义字段定义列表（遵守项目可见性）。"""
    projectCustomFields(projectId: ID!): [ProjectCustomField!]!
    """按 id 读取自定义字段定义（遵守项目可见性）。"""
    projectCustomField(id: ID!): ProjectCustomField
    """项目的健康更新列表（新 → 旧）。"""
    projectUpdates(projectId: ID!): [ProjectUpdate!]!
    """生成项目状态更新草稿（确定性聚合可见任务/里程碑/历史更新；不落盘）。"""
    projectUpdateDraft(projectId: ID!): ProjectUpdateDraft!
    """读取项目状态更新提醒设置。"""
    projectUpdateReminder(projectId: ID!): ProjectUpdateReminder!
    """Workload / Capacity 只读报告（按成员聚合；严格遵守任务可见性与项目角色）。"""
    workload(from: String, to: String, projectId: ID): WorkloadReport!
    """Portfolio / Program 只读组合视图（按项目可见性与 canViewTask 聚合）。"""
    portfolio(initiativeId: ID, projectIds: [ID!]): PortfolioReport!
    """Goals / OKR 列表（按项目可见性过滤；可按 projectId 过滤）。"""
    goals(projectId: ID): [Goal!]!
    """按 id 读取 Goal（遵守项目可见性）。"""
    goal(id: ID!): Goal
    """自定义 Reporting Dashboard 列表（遵守项目可见性）。"""
    dashboards(projectId: ID): [Dashboard!]!
    """按 id 读取 Dashboard（遵守项目可见性）。"""
    dashboard(id: ID!): Dashboard
    """计算 Dashboard 图表数据（可见任务聚合）。"""
    dashboardData(id: ID!): DashboardData
    """任务的全部业务审批（独立于 TaskAcceptance）。"""
    taskApprovals(taskId: ID!): [Approval!]!
    """按 id 读取业务审批。"""
    approval(id: ID!): Approval
    """附件（图片/PDF）的全部 Proofing 区域批注。"""
    attachmentAnnotations(attachmentId: ID!): [ProofingAnnotation!]!
    """项目时间线（甘特条/依赖边/里程碑；只读，遵守可见性）。"""
    projectTimeline(projectId: ID!): TimelineReport!
    """组合时间线（跨项目依赖，遵守可见性与项目范围）。"""
    portfolioTimeline(projectIds: [ID!]): TimelineReport!
    """Workspace 级 Record 表列表。"""
    recordTables: [RecordTable!]!
    """按 id 读取 Record 表。"""
    recordTable(id: ID!): RecordTable
    """某张 Record 表的全部记录（新 → 旧）。"""
    records(tableId: ID!): [RecordRow!]!
    """会议捕获记录列表（可按项目过滤）。"""
    meetingCaptures(projectId: ID): [MeetingCapture!]!
    """按 id 读取会议捕获。"""
    meetingCapture(id: ID!): MeetingCapture
    """循环任务规则列表（可按项目过滤）。"""
    taskRecurrences(projectId: ID): [TaskRecurrence!]!
    """Rules 列表（可按项目过滤）。"""
    rules(projectId: ID): [Rule!]!
    """按 id 读取 Rule。"""
    rule(id: ID!): Rule
    """内置规则模板库。"""
    ruleTemplates: [RuleTemplate!]!
    """规则执行活动日志（新 → 旧）。"""
    ruleRuns(ruleId: ID, taskId: ID, limit: Int): [RuleRun!]!
    """检测当前 git 工作区相对 Project Branch 的对齐状态与建议动作（只读，不自动切换）。"""
    projectBranchAlignment(projectId: ID!): GitBranchAlignment!
    """内置项目模板列表（Project Templates / Workflow Bundles 画廊）。"""
    projectTemplates: [ProjectTemplateSummary!]!
    """按 id 预览项目模板的配置包（YAML / JSON）。"""
    projectTemplate(id: String!): ProjectTemplatePreview
    """工作区 Workload 容量配置（默认周工时 + 成员覆盖）。"""
    workloadCapacity: WorkloadCapacity!
    """任务级 Agent 会话摘要（delegate + 最近运行状态 / 运行列表；遵守任务可见性）。"""
    taskAgentSession(taskId: ID!): TaskAgentSession!
    """当前登录用户的 Inbox 通知（按优先级与时间倒序；snooze 未到期默认隐藏）。"""
    inbox(filter: InboxFilterInput): [Notification!]!
    """当前登录用户的未读通知数量（不含 snooze 隐藏）。"""
    inboxUnreadCount: Int!
    """当前登录用户显式订阅的任务 id 列表。"""
    taskSubscriptions: [ID!]!
    """用量账本与定价表元信息（需 TASKS_READ）。"""
    usageMeta: UsageMeta!
    """全局搜索（任务 / 提案 / 文档 / Research / 专家 / Stage / 运行；遵守 private 可见性）。"""
    search(query: String!, limit: Int): [SearchResult!]!
    """只读任务与 Agent 度量（可复用 SavedView 筛选条件；遵守 private 可见性）。"""
    insights(filter: TaskViewFiltersInput): TaskInsights!
    """Review 队列（按待人工评审 / Agent 审阅中 / 已通过 / 需修改筛选）。"""
    reviewQueue(filter: ReviewQueueFilterInput): [ReviewQueueItem!]!
    """待分诊队列（按项目过滤；snooze 到期自动回到队列）。"""
    triageQueue(projectId: ID): [Task!]!
    """全部 Triage 规则。"""
    triageRules: [TriageRule!]!
    """任务关系（可按任务过滤；返回含方向的关系列表）。"""
    taskRelations(taskId: ID): [TaskRelation!]!
    """项目级工作流设置（缺失时返回默认值）。"""
    projectWorkflowSettings(projectId: ID!): ProjectWorkflowSettings!
    """全部 Automations。"""
    automations: [Automation!]!
    """按 id 读取 Automation。"""
    automation(id: ID!): Automation
    """某 Automation 的运行历史（来自 AgentRunRecord.automationId）。"""
    automationRuns(automationId: ID!): [AgentRunRecord!]!
    """工作区 / 项目级 Agent guidance 与生效内容。"""
    agentGuidance(projectId: ID): AgentGuidance!
    """外部 MCP connectors 配置（工作区管理员可管理；读取需 WORKSPACE_READ）。"""
    mcpConnectors: [McpConnector!]!
    """按 id 读取 MCP connector。"""
    mcpConnector(id: ID!): McpConnector
    """探测 MCP connector 的远端工具与允许 / 拒绝列表（管理员）。"""
    probeMcpConnector(id: ID!): McpConnectorProbe!
    """出站 Webhook 端点列表（仅 Human 工作区所有者 / 管理员；secret 脱敏）。"""
    webhookEndpoints: [WebhookEndpoint!]!
    """按 id 读取出站 Webhook 端点（仅 Human 工作区所有者 / 管理员；secret 脱敏）。"""
    webhookEndpoint(id: ID!): WebhookEndpoint
    """Webhook 投递日志（新 → 旧，游标分页；仅 Human 工作区所有者 / 管理员）。"""
    webhookDeliveries(endpointId: ID, limit: Int, cursor: String): WebhookDeliveryPage!
    """只读分享链接列表（可按资源类型 / 资源 id 过滤；仅 Human 工作区所有者 / 管理员）。"""
    shareLinks(resourceKind: ShareLinkResourceKind, resourceId: ID): [ShareLink!]!
    """外部 Intake Form 列表（可按项目过滤；仅 Human 工作区所有者 / 管理员；含 token）。"""
    intakeForms(projectId: ID): [IntakeForm!]!
    """项目成员列表（工作区 owner/admin 或项目 admin；需 manage_project_members）。"""
    projectMembers(projectId: ID!): [ProjectMember!]!
    """按 id 读取外部 Intake Form（仅 Human 工作区所有者 / 管理员）。"""
    intakeForm(id: ID!): IntakeForm
    """工时记录列表（按任务 / 用户 / 项目 / 时间范围过滤；可见性按任务过滤；需 TASKS_READ）。"""
    worklogs(filter: WorklogFilterInput): [Worklog!]!
    """当前主体进行中的计时器（每用户每工作区最多一个；需 TASKS_READ）。"""
    activeTimer: ActiveTimer
    """工时简单报表（总计 + 按用户 / 任务 / 日期聚合；需 TASKS_READ）。"""
    worklogReport(filter: WorklogFilterInput): WorklogReport!
    """导出工时 CSV（防公式注入；需 TASKS_READ + 任务可见性过滤）。"""
    exportWorklogsCsv(filter: WorklogFilterInput): String!
    """知识库文档列表（按可见性与作用域 / 项目过滤）。"""
    documents(projectId: ID, scope: DocumentScope): [Document!]!
    """按 id 读取文档。"""
    document(id: ID!): Document
    """按分享 token 读取文档（需登录且具备文档可见权限）。"""
    documentByShareToken(token: String!): Document
    """文档版本历史（新 → 旧）。"""
    documentVersions(documentId: ID!): [DocumentVersion!]!
    """对比两个文档版本（行级 diff；需 WORKSPACE_READ + 文档可见）。"""
    documentDiff(documentId: ID!, fromVersion: Int!, toVersion: Int!): DocumentDiff!
    """导出文档为 Markdown / 安全 HTML（需 WORKSPACE_READ + 文档可见；写审计 document.exported）。"""
    documentExport(documentId: ID!, format: DocumentExportFormat = markdown): DocumentExport!
    """内置文档模板。"""
    documentTemplates: [DocumentTemplate!]!
    """RAG 知识检索状态与索引构成（LightRAG 健康检查 + 工作区共享知识源索引统计；需 TASKS_READ）。"""
    ragStatus: RagStatus!
    """RAG 知识检索：优先 LightRAG（默认 mix 模式），不可用时回退本地关键词检索；引用映射回 workingplane:// URI（需 TASKS_READ）。"""
    ragSearch(query: String!, mode: String, limit: Int): RagSearchResult!
  }

  type Mutation {
    """注册新用户并自动登录（写入 HTTP-only 会话 Cookie）。"""
    register(input: RegisterInput!): AuthPayload!
    """用户名 + 密码登录。"""
    login(input: LoginInput!): AuthPayload!
    """退出登录并清除会话 Cookie。"""
    logout: Boolean!
    """创建 Agent API Token（仅 Human 登录用户；明文 token 仅返回一次）。"""
    createAgentToken(input: CreateAgentTokenInput!): AgentTokenPayload!
    """吊销 Agent API Token（仅 Human 登录用户）。"""
    revokeAgentToken(id: ID!): Boolean!
    """设置 Agent Token 月度 token / 费用预算（仅工作区所有者或管理员；传 null 取消限制）。"""
    updateAgentTokenBudget(id: ID!, monthlyTokenBudget: Int, monthlyCostBudgetUsd: Float): Agent!
    """创建任务卡，并在同一次请求中写入 Team 角色配置；reporterId 取自当前登录用户。"""
    createTask(input: CreateTaskInput!): Task!
    """局部更新任务卡或 Team 配置；可携带 expectedVersion 做乐观并发控制。"""
    updateTask(input: UpdateTaskInput!): Task!
    """认领任务（30 分钟无活跃自动释放）。"""
    claimTask(id: ID!): Task!
    """记录一次任务卡点击（当前主体为 Human 或 Agent；仅 visible 任务可记），返回最新互动计数。"""
    recordTaskClick(taskId: ID!): TaskEngagement!
    """记录一次任务卡阅读（当前主体为 Human 或 Agent；仅 visible 任务可记），返回最新互动计数。"""
    recordTaskRead(taskId: ID!): TaskEngagement!
    """释放自己认领的任务。"""
    releaseTask(id: ID!): Task!
    """删除任务卡（移入垃圾箱，可在保留期内恢复；需 TASKS_WRITE + 任务可见）。"""
    deleteTask(id: ID!): Boolean!
    """从垃圾箱恢复任务卡（保留关联活动 / 评论 / KDEC 等；需 TASKS_WRITE + 任务可见）。"""
    restoreTask(id: ID!): Task!
    """永久删除垃圾箱中的任务卡并清理关联记录（需 TASKS_WRITE + 任务可见）。"""
    purgeTrashTask(id: ID!): Boolean!
    """更新工作区垃圾箱保留天数（1–365；仅 Human 工作区成员）。"""
    updateTrashSettings(retentionDays: Int!): TrashSettings!
    """新建备忘录；actor 取自 GraphQL context。"""
    createMemo(input: MemoCreateInput!): Memo!
    """更新备忘录标题与正文。"""
    updateMemo(input: MemoUpdateInput!): Memo!
    """新增提交记录；actor 取自 GraphQL context。"""
    createSubmission(input: SubmissionCreateInput!): Submission!
    """新增评论；actor 取自 GraphQL context。"""
    createReview(input: ReviewCreateInput!): Review!
    """提交任务验收/审查记录（通过/驳回 + 意见 + 证据 + commit）；更新任务验收字段并写入时间轴。"""
    submitTaskAcceptance(input: SubmitTaskAcceptanceInput!): Task!
    """新建关键决策证据卡（Agent / 运行时写入；需 ACTIVITY_WRITE + 任务可见）。"""
    createDecisionEvidence(input: CreateDecisionEvidenceInput!): KeyDecisionEvidence!
    """更新关键决策证据卡（Human 裁定 / 核验 / surfaced；需 ACTIVITY_WRITE + 任务可见）。"""
    updateDecisionEvidence(input: UpdateDecisionEvidenceInput!): KeyDecisionEvidence!
    """新建任务级评论（需 ACTIVITY_WRITE + 任务可见；支持一层回复）。"""
    createTaskComment(input: CreateTaskCommentInput!): TaskComment!
    """更新任务评论（仅作者或工作区管理员；支持 expectedVersion 乐观锁）。"""
    updateTaskComment(input: UpdateTaskCommentInput!): TaskComment!
    """软删除任务评论（仅作者或工作区管理员；清空正文并保留审计元数据）。"""
    deleteTaskComment(id: ID!, expectedVersion: Int): Boolean!
    """删除一条协作记录并清理正文文件。"""
    deleteActivity(kind: ActivityKind!, id: ID!): Boolean!
    """新建独立工作区（创建者成为所有者与成员；数据目录由服务端自动分配并隔离）。"""
    createWorkspace(input: CreateWorkspaceInput!): WorkspaceSummary!
    """向当前工作区添加成员（工作区所有者或管理员，按用户名）。"""
    addWorkspaceMember(workspaceId: ID!, username: String!): WorkspaceSummary!
    """设置工作区成员角色（admin / member；仅工作区所有者）。"""
    updateWorkspaceMemberRole(workspaceId: ID!, userId: ID!, role: WorkspaceMemberRole!): WorkspaceSummary!
    """移除工作区成员（所有者或管理员；管理员不能移除所有者或其他管理员）。"""
    removeWorkspaceMember(workspaceId: ID!, userId: ID!): WorkspaceSummary!
    """转让工作区所有权（仅当前所有者；新所有者必须是成员）。"""
    transferWorkspaceOwnership(workspaceId: ID!, newOwnerId: ID!): WorkspaceSummary!
    """归档工作区（软归档；仅所有者；默认工作区不可归档）。"""
    archiveWorkspace(workspaceId: ID!): WorkspaceSummary!
    """恢复已归档工作区（所有者或实例管理员）。"""
    restoreWorkspace(workspaceId: ID!): WorkspaceSummary!
    """修改账号的实例角色（仅实例所有者）。"""
    setUserRole(userId: ID!, role: UserRole!): User!
    """禁用 / 启用账号（实例所有者 / 管理员；管理员不能操作实例所有者）。"""
    setUserDisabled(userId: ID!, disabled: Boolean!): User!
    """强制下线账号（清理其全部会话），返回清理的会话数。"""
    forceLogoutUser(userId: ID!): Int!
    """重置账号密码并返回一次性临时密码（不写入审计）。"""
    resetUserPassword(userId: ID!): String!
    """实例管理台跨工作区应急吊销 Agent Token。"""
    revokeAgentTokenAsAdmin(id: ID!): Boolean!
    """更新实例设置（仅实例所有者）。"""
    updateInstanceSettings(input: UpdateInstanceSettingsInput!): InstanceSettings!
    """更新当前工作区 Agent 策略（仅工作区所有者 / 管理员）。"""
    updateWorkspaceAgentPolicy(input: WorkspaceAgentPolicyInput!): WorkspaceAgentPolicy!
    """创建专家（仅工作区所有者 / 管理员）。"""
    createExpert(input: CreateExpertInput!): Expert!
    """更新专家（需要编辑权限；可携带 expectedVersion 做乐观并发控制）。"""
    updateExpert(input: UpdateExpertInput!): Expert!
    """启用 / 停用专家（需要编辑权限；可携带 expectedVersion）。"""
    setExpertEnabled(id: ID!, enabled: Boolean!, expectedVersion: Int): Expert!
    """删除专家（需要编辑权限）；同步清理其他专家 canCallExpertIds 中的引用。"""
    deleteExpert(id: ID!): Boolean!
    """从静态助手市场模板一键添加专家（仅工作区所有者 / 管理员）。"""
    addExpertFromTemplate(input: AddExpertFromTemplateInput!): Expert!
    """新建可复用 Skill（Human owner/admin 或 WORKSPACE_WRITE Agent；审计 skill.created）。"""
    createSkill(input: CreateSkillInput!): Skill!
    """更新可复用 Skill（支持 expectedVersion 乐观锁；审计 skill.updated）。"""
    updateSkill(input: UpdateSkillInput!): Skill!
    """启用 / 停用可复用 Skill（支持 expectedVersion；审计 skill.enabled/disabled）。"""
    setSkillEnabled(id: ID!, enabled: Boolean!, expectedVersion: Int): Skill!
    """删除可复用 Skill 并清理 Expert.skillIds 引用（审计 skill.deleted）。"""
    deleteSkill(id: ID!): Boolean!
    """创建长期记忆 / 规则（Human 按作用域权限；Agent Token 仅可创建带来源的 lesson/background）。"""
    createMemory(input: CreateMemoryInput!): MemoryEntry!
    """受控「记住这条规则 / 教训」入口（默认 lesson；权限同 createMemory）。"""
    rememberMemory(input: RememberMemoryInput!): MemoryEntry!
    """更新长期记忆（Human；支持 expectedVersion 乐观锁）。"""
    updateMemory(input: UpdateMemoryInput!): MemoryEntry!
    """启用 / 停用长期记忆（Human；支持 expectedVersion）。"""
    setMemoryEnabled(id: ID!, enabled: Boolean!, expectedVersion: Int): MemoryEntry!
    """删除长期记忆（Human 按作用域权限）。"""
    deleteMemory(id: ID!): Boolean!
    """重建当前工作区上下文链接索引（owner / admin），返回链接数量。"""
    rebuildLinksIndex: Int!
    """新建 Area（工作区内项目分组）。"""
    createArea(name: String!): Area!
    """新建 Project（工作区内任务容器）。"""
    createProject(input: CreateProjectInput!): Project!
    """从 main 项目创建项目分支（继承配置并按范围复制任务；审计 project.branch.created）。"""
    createProjectBranch(input: CreateProjectBranchInput!): Project!
    """放弃项目分支（active / merge_requested → abandoned；不影响 main；审计 project.branch.abandoned）。"""
    abandonProjectBranch(id: ID!): Project!
    """创建合并请求（计算三方 diff 与冲突；分支置 merge_requested；审计 project.branch.merge_requested）。"""
    createMergeRequest(input: CreateMergeRequestInput!): MergeRequest!
    """刷新合并请求 diff（main/branch 变化后重算，清空冲突解决与审批，回到 open）。"""
    refreshMergeRequest(id: ID!, expectedVersion: Int): MergeRequest!
    """批准合并请求（仅 Human 项目 admin/owner；要求冲突清零且 main/branch 未变化）。"""
    approveMergeRequest(id: ID!, comment: String, expectedVersion: Int): MergeRequest!
    """拒绝合并请求（仅 Human 项目 admin/owner；分支回到 active）。"""
    rejectMergeRequest(id: ID!, reason: String, expectedVersion: Int): MergeRequest!
    """解决合并冲突（main / branch / manual；已批准 MR 回到 open 并清空审批）。"""
    resolveMergeConflict(input: ResolveMergeConflictInput!, expectedVersion: Int): MergeRequest!
    """执行合并（要求 approved 且无未解决冲突；仅 Human；审计 project.branch.merged）。"""
    mergeProjectBranch(id: ID!, expectedVersion: Int): MergeProjectBranchResult!
    """回滚整次合并（revert_merge；仅 Human 项目 admin/owner；审计 project.branch.rollback_applied）。"""
    rollbackProjectMerge(id: ID!, input: RollbackProjectMergeInput!): RollbackProjectMergeResult!
    """重新打开已合并/已回滚的分支（merged/reverted → active；审计 project.branch.reopened）。"""
    reopenProjectBranch(id: ID!): Project!
    """更新合并请求 cherry-pick 选择范围（重算 diff，清空冲突解决与审批）。"""
    updateMergeSelection(id: ID!, selection: MergeSelectionInput!, expectedVersion: Int): MergeRequest!
    """同步 main 变更到分支（rebase）：应用 main 单边修改并更新 base revision；冲突时报错不写入。"""
    rebaseProjectBranch(id: ID!): RebaseProjectBranchResult!
    """恢复 main 项目到指定历史快照（生成新 revision 保留历史；仅 Human 项目管理员/所有者）。"""
    restoreProjectSnapshot(projectId: ID!, revisionId: ID!): ProjectRevision!
    """将分支项目配置安全合并到 main（复用配置包导入；保留 main 身份元信息；仅 Human owner/admin）。"""
    mergeBranchProjectConfig(sourceBranchId: ID!, dryRun: Boolean = false, conflictPolicy: ConfigConflictPolicy = merge): ProjectConfigImportResult!
    """更新项目 Overview 概览文字（Markdown，≤20000 字符）。"""
    updateProjectOverview(projectId: ID!, overview: String!): Project!
    """更新项目级 Estimate 估算系统（none 关闭 / points / categories / time；需 WORKSPACE_WRITE）。"""
    updateProjectEstimateSystem(projectId: ID!, estimateSystem: EstimateSystem!): Project!
    """导入项目配置包（YAML 或 JSON 字符串；支持 dryRun 与 conflictPolicy skip|merge|overwrite；仅 Human 工作区 owner/admin；不覆盖已有任务/活动）。"""
    importProjectConfig(projectId: ID!, payload: String!, dryRun: Boolean = false, conflictPolicy: ConfigConflictPolicy = merge): ProjectConfigImportResult!
    """新建提案（聚合多张任务卡的总卡片）。"""
    createProposal(input: CreateProposalInput!): Proposal!
    """更新提案标题 / 目标 / 状态。"""
    updateProposal(input: UpdateProposalInput!): Proposal!
    """删除提案；名下任务保留并解除 proposalId 归属。"""
    deleteProposal(id: ID!): Boolean!
    """新建研究报告。"""
    createResearch(input: ResearchCreateInput!): ResearchReport!
    """上传项目附件（GraphQL multipart request，文件字段 Upload）；kind=stage/research 仅接受 .md 文档。"""
    uploadAttachment(projectId: ID!, file: Upload!, kind: AttachmentKind = general): Attachment!
    """删除项目附件并清理磁盘文件。"""
    deleteAttachment(id: ID!): Boolean!
    """新建项目参考资料（外部网页 / 书籍 / 工具链接）。"""
    createReference(input: CreateReferenceInput!): ReferenceEntry!
    """更新参考资料；只修改传入字段。"""
    updateReference(input: UpdateReferenceInput!): ReferenceEntry!
    """删除参考资料。"""
    deleteReference(id: ID!): Boolean!
    """抓取参考资料网页正文并保存为固定站内 Markdown 快照（轻量 Markdown clip；失败时快照 status=failed 并记录 error）。"""
    clipReference(id: ID!): ReferenceEntry!
    """新建项目复盘沉淀条目。"""
    createRetroEntry(input: CreateRetroEntryInput!): RetroEntry!
    """更新复盘沉淀条目；只修改传入字段。"""
    updateRetroEntry(input: UpdateRetroEntryInput!): RetroEntry!
    """删除复盘沉淀条目。"""
    deleteRetroEntry(id: ID!): Boolean!
    """运行 plan 角色 Agent：读取任务上下文 / 协作记录 / Research，生成计划并写入 Memo。"""
    runPlanAgent(input: RunPlanAgentInput!): AgentRunResult!
    """按角色运行服务端 Agent（plan / coding / test / reviewer / research），写入结果并返回。"""
    runAgent(input: RunAgentInput!): AgentRunResult!
    """按 Team 配置依次串联运行多个角色（默认 plan → coding → test → reviewer）。"""
    runTeamPipeline(input: RunTeamPipelineInput!): TeamPipelineResult!
    """取消一次运行中的 Agent（AbortSignal），成功返回 true。"""
    cancelAgentRun(runId: ID!): Boolean!
    """重试一次已结束的运行：按原任务/项目与角色创建新 run，并记录 previousRunId 关联。"""
    retryAgentRun(runId: ID!, extraInstructions: String): AgentRunResult!
    """将运行中的 Agent 标记为 Needs Input（waiting_input）并发送 elicitation 提示。"""
    requestAgentInput(runId: ID!, prompt: String!): AgentRunRecord!
    """回复 Needs Input 输入并续跑（旧 run 取消，新 run previousRunId 关联旧 run）。"""
    submitAgentInput(runId: ID!, input: String!): AgentRunResult!
    """创建本地 daemon 专用 Token（明文仅返回一次；仅工作区所有者 / 管理员）。"""
    createLocalDaemonToken(input: CreateLocalDaemonTokenInput!): LocalDaemonTokenCreated!
    """吊销本地 daemon 专用 Token（仅工作区所有者 / 管理员）。"""
    revokeLocalDaemonToken(id: ID!): Boolean!
    """设置项目绑定的 Git 仓库与默认分支（Human）。"""
    setProjectRepository(input: SetProjectRepositoryInput!): ProjectRepository!
    """清除项目仓库绑定（Human）。"""
    clearProjectRepository(projectId: ID!): Boolean!
    """在指定本地 Runtime 的 CLI 上发起一次任务运行（入队，等待 daemon 领取）。"""
    startLocalRun(input: StartLocalRunInput!): StartLocalRunResult!
    """daemon 注册或更新本地 Runtime（daemon Token）。"""
    registerLocalRuntime(input: RegisterLocalRuntimeInput!): LocalRuntime!
    """daemon 心跳并续租活动运行（daemon Token）。"""
    heartbeatLocalRuntime(input: HeartbeatLocalRuntimeInput!): LocalRuntimeHeartbeatResult!
    """daemon 领取排队中的本地运行（daemon Token；无任务返回 null）。"""
    claimLocalRun(input: ClaimLocalRunInput!): LocalRunClaim
    """daemon 批量上报运行事件（daemon Token）。"""
    appendLocalRunEvents(input: AppendLocalRunEventsInput!): LocalRunEventAppendResult!
    """daemon 上报运行完成（daemon Token；服务端写 Memo/Submission 并推进 review）。"""
    completeLocalRun(input: CompleteLocalRunInput!): LocalRunCompletionResult!
    """daemon 上报运行失败/取消（daemon Token）。"""
    failLocalRun(input: FailLocalRunInput!): AgentRunRecord!
    """向运行中的本地 CLI 运行提交纠偏指令（Steering；当前仅 pi 支持）。"""
    steerLocalRun(input: SteerLocalRunInput!): Boolean!
    """daemon 高频轮询活动运行的取消标记与待投递纠偏指令（daemon Token）。"""
    pollLocalRunCommands(input: PollLocalRunCommandsInput!): LocalRunCommandsResult!
    """新建保存视图（共享视图或当前主体的个人视图；需 TASKS_WRITE）。"""
    createSavedView(input: CreateSavedViewInput!): SavedView!
    """更新保存视图（所有者或工作区管理者；支持 expectedVersion 乐观锁）。"""
    updateSavedView(input: UpdateSavedViewInput!): SavedView!
    """删除保存视图（所有者或工作区管理者）。"""
    deleteSavedView(id: ID!): Boolean!
    """新建项目里程碑（需 WORKSPACE_WRITE）。"""
    createMilestone(input: CreateMilestoneInput!): Milestone!
    """更新项目里程碑（支持 expectedVersion 乐观锁；需 WORKSPACE_WRITE）。"""
    updateMilestone(input: UpdateMilestoneInput!): Milestone!
    """删除项目里程碑并解除任务关联（需 WORKSPACE_WRITE）。"""
    deleteMilestone(id: ID!): Boolean!
    """新建项目周期（Cycle；需 WORKSPACE_WRITE）。"""
    createCycle(input: CreateCycleInput!): Cycle!
    """更新项目周期（支持 expectedVersion 乐观锁；需 WORKSPACE_WRITE）。"""
    updateCycle(input: UpdateCycleInput!): Cycle!
    """删除项目周期并解除任务 cycleId 关联（需 WORKSPACE_WRITE）。"""
    deleteCycle(id: ID!): Boolean!
    """完成项目周期（可选 migrateToCycleId 将未完成任务迁移到同项目另一个未完成周期；需 WORKSPACE_WRITE）。"""
    completeCycle(id: ID!, migrateToCycleId: ID, expectedVersion: Int): Cycle!
    """新建项目交付模块（Module；需 WORKSPACE_WRITE）。"""
    createModule(input: CreateModuleInput!): Module!
    """更新项目交付模块（支持 expectedVersion 乐观锁；需 WORKSPACE_WRITE）。"""
    updateModule(input: UpdateModuleInput!): Module!
    """删除项目交付模块并从任务 moduleIds 中移除（需 WORKSPACE_WRITE）。"""
    deleteModule(id: ID!): Boolean!
    """新建项目任务类型（TaskType；需 WORKSPACE_WRITE）。"""
    createTaskType(input: CreateTaskTypeInput!): TaskType!
    """更新项目任务类型（支持 expectedVersion；需 WORKSPACE_WRITE）。"""
    updateTaskType(input: UpdateTaskTypeInput!): TaskType!
    """删除项目任务类型并清空任务 typeId 与字段适用范围引用（需 WORKSPACE_WRITE）。"""
    deleteTaskType(id: ID!): Boolean!
    """新建项目自定义字段定义（需 WORKSPACE_WRITE）。"""
    createProjectCustomField(input: CreateProjectCustomFieldInput!): ProjectCustomField!
    """更新项目自定义字段定义（支持 expectedVersion；需 WORKSPACE_WRITE）。"""
    updateProjectCustomField(input: UpdateProjectCustomFieldInput!): ProjectCustomField!
    """删除项目自定义字段定义并从任务 customFields 中移除对应值（需 WORKSPACE_WRITE）。"""
    deleteProjectCustomField(id: ID!): Boolean!
    """新建项目健康更新（health + Markdown 正文；需 WORKSPACE_WRITE）。"""
    createProjectUpdate(input: CreateProjectUpdateInput!): ProjectUpdate!
    """更新项目健康更新（支持 expectedVersion；需 WORKSPACE_WRITE）。"""
    updateProjectUpdate(input: UpdateProjectUpdateInput!): ProjectUpdate!
    """删除项目健康更新（需 WORKSPACE_WRITE）。"""
    deleteProjectUpdate(id: ID!): Boolean!
    """更新项目状态更新提醒设置（cron + 时区；写审计 project_update.reminder_updated）。"""
    updateProjectUpdateReminder(input: UpdateProjectUpdateReminderInput!): ProjectUpdateReminder!
    """更新工作区 Workload 容量配置（默认周工时 + 成员覆盖；写审计 workload.capacity_updated）。"""
    updateWorkloadCapacity(input: UpdateWorkloadCapacityInput!): WorkloadCapacity!
    """从内置项目模板一键创建项目并应用配置（仅 Human 工作区所有者 / 管理员）。"""
    createProjectFromTemplate(input: CreateProjectFromTemplateInput!): CreateProjectFromTemplateResult!
    """创建 Goal（仅 Human 工作区所有者 / 管理员；审计 goal.created）。"""
    createGoal(input: CreateGoalInput!): Goal!
    """更新 Goal（支持 expectedVersion；仅 Human 工作区所有者 / 管理员；审计 goal.updated）。"""
    updateGoal(input: UpdateGoalInput!): Goal!
    """删除 Goal（子目标解除父级；仅 Human 工作区所有者 / 管理员；审计 goal.deleted）。"""
    deleteGoal(id: ID!): Boolean!
    """创建自定义 Reporting Dashboard（需 WORKSPACE_WRITE；审计 dashboard.created）。"""
    createDashboard(input: CreateDashboardInput!): Dashboard!
    """更新自定义 Reporting Dashboard（支持 expectedVersion；审计 dashboard.updated）。"""
    updateDashboard(input: UpdateDashboardInput!): Dashboard!
    """删除自定义 Reporting Dashboard（审计 dashboard.deleted）。"""
    deleteDashboard(id: ID!): Boolean!
    """为任务发起业务审批（需 TASKS_WRITE + 任务可见；审计 approval.requested）。"""
    requestTaskApproval(input: RequestTaskApprovalInput!): Approval!
    """对业务审批做出决定（approved / rejected / changes_requested；审计 approval.decided）。"""
    decideTaskApproval(id: ID!, decision: ApprovalDecision!, comment: String): Approval!
    """创建图片/PDF 附件的 Proofing 区域批注，并可同时写入任务评论（需 ACTIVITY_WRITE）。"""
    createAttachmentAnnotation(input: CreateAttachmentAnnotationInput!): ProofingAnnotation!
    """更新 Proofing 区域批注（作者或工作区管理员；支持 expectedVersion）。"""
    updateAttachmentAnnotation(input: UpdateAttachmentAnnotationInput!): ProofingAnnotation!
    """删除 Proofing 区域批注（作者或工作区管理员）。"""
    deleteAttachmentAnnotation(id: ID!): Boolean!
    """时间线拖拽改期：校验前置/后续依赖截止日并更新任务 dueDate（需 TASKS_WRITE；审计 task.timeline_rescheduled）。"""
    rescheduleTimelineTask(taskId: ID!, dueDate: String, expectedVersion: Int): Task!
    """创建 Record 表（需 WORKSPACE_WRITE；审计 record_table.created）。"""
    createRecordTable(input: CreateRecordTableInput!): RecordTable!
    """更新 Record 表（支持 expectedVersion；审计 record_table.updated）。"""
    updateRecordTable(input: UpdateRecordTableInput!): RecordTable!
    """删除 Record 表及其记录（审计 record_table.deleted）。"""
    deleteRecordTable(id: ID!): Boolean!
    """新建 Record 行（校验字段类型与 task_reference；审计 record.created）。"""
    createRecord(input: CreateRecordInput!): RecordRow!
    """更新 Record 行（支持 expectedVersion；审计 record.updated）。"""
    updateRecord(input: UpdateRecordInput!): RecordRow!
    """删除 Record 行（审计 record.deleted）。"""
    deleteRecord(id: ID!): Boolean!
    """从 CSV 导入记录（首行表头匹配字段名/id；审计 record.imported）。"""
    importRecordsCsv(tableId: ID!, csv: String!): RecordImportResult!
    """从会议记录提取建议任务（确定性解析；不直接创建任务；审计 meeting.capture_created）。"""
    extractMeetingCapture(input: ExtractMeetingCaptureInput!): MeetingCapture!
    """确认会议建议任务并创建（幂等；审计 meeting.tasks_created）。"""
    acceptMeetingSuggestions(input: AcceptMeetingSuggestionsInput!): AcceptMeetingSuggestionsResult!
    """创建循环任务规则（审计 task_recurrence.created）。"""
    createTaskRecurrence(input: CreateTaskRecurrenceInput!): TaskRecurrence!
    """更新循环任务规则（支持 expectedVersion；审计 task_recurrence.updated）。"""
    updateTaskRecurrence(input: UpdateTaskRecurrenceInput!): TaskRecurrence!
    """删除循环任务规则（审计 task_recurrence.deleted）。"""
    deleteTaskRecurrence(id: ID!): Boolean!
    """立即执行一次循环任务规则（创建下一次任务并推进 nextRunAt；审计 task_recurrence.run）。"""
    runTaskRecurrence(id: ID!): RunTaskRecurrenceResult!
    """创建 Rule（需 WORKSPACE_WRITE；审计 rule.created）。"""
    createRule(input: CreateRuleInput!): Rule!
    """从规则模板创建 Rule（审计 rule.created）。"""
    createRuleFromTemplate(input: CreateRuleFromTemplateInput!): Rule!
    """更新 Rule（支持 expectedVersion；审计 rule.updated）。"""
    updateRule(input: UpdateRuleInput!): Rule!
    """删除 Rule（审计 rule.deleted）。"""
    deleteRule(id: ID!): Boolean!
    """运行当前任务被委派的专家，并返回 AgentRunResult（需任务已委派 expert；外部 Agent 由 MCP/API 认领）。"""
    runDelegatedAgent(input: RunDelegatedAgentInput!): AgentRunResult!
    """标记单条 Inbox 通知已读 / 未读（仅当前用户自己的通知）。"""
    markNotificationRead(id: ID!, read: Boolean = true): Notification!
    """将当前用户全部未读通知标记为已读；返回标记数量。"""
    markAllNotificationsRead: Int!
    """设置通知稍后提醒时间（ISO 时间；过去时间或空字符串表示取消 snooze）。"""
    snoozeNotification(id: ID!, until: String!): Notification!
    """归档 / 取消归档通知（仅当前用户自己的通知）。"""
    archiveNotification(id: ID!, archived: Boolean = true): Notification!
    """收藏 / 取消收藏通知（仅当前用户自己的通知）。"""
    bookmarkNotification(id: ID!, bookmarked: Boolean = true): Notification!
    """批量归档（清空收件箱）；onlyRead=true 时仅归档已读通知。"""
    archiveAllNotifications(onlyRead: Boolean = false): Int!
    """从通知直接回复关联任务评论（复用 TaskComment @提及/通知/审计链路）。"""
    replyToNotification(id: ID!, body: String!, parentCommentId: ID): TaskComment!
    """从通知一键创建跟进任务（默认归属通知所属项目与来源任务）。"""
    createFollowUpTaskFromNotification(id: ID!, title: String, notes: String): Task!
    """订阅任务：后续该任务的事件会进入当前用户 Inbox。"""
    subscribeTask(taskId: ID!): Boolean!
    """退订任务。"""
    unsubscribeTask(taskId: ID!): Boolean!
    """创建 Triage 规则（仅工作区所有者 / 管理员）。"""
    createTriageRule(input: CreateTriageRuleInput!): TriageRule!
    """更新 Triage 规则（仅工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateTriageRule(input: UpdateTriageRuleInput!): TriageRule!
    """删除 Triage 规则（仅工作区所有者 / 管理员）。"""
    deleteTriageRule(id: ID!): Boolean!
    """接受分诊任务（进入普通任务流）。"""
    acceptTriageTask(id: ID!): Task!
    """拒绝分诊任务（必须填写原因；写审计）。"""
    declineTriageTask(id: ID!, reason: String!): Task!
    """标记重复任务（必须指定主任务）。"""
    markTriageDuplicate(id: ID!, primaryTaskId: ID!): Task!
    """稍后处理分诊任务（until 为未来 ISO 时间）。"""
    snoozeTriageTask(id: ID!, until: String!): Task!
    """新建任务关系（blocking / blocked_by / related / duplicate）。"""
    createTaskRelation(input: CreateTaskRelationInput!): TaskRelation!
    """删除任务关系（同步清理 blockedBy）。"""
    deleteTaskRelation(id: ID!): Boolean!
    """合并重复任务到主任务（迁移协作记录并标记 duplicate 关系）。"""
    mergeDuplicateTasks(duplicateTaskId: ID!, primaryTaskId: ID!): MergeDuplicateResult!
    """更新项目级工作流设置（仅工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateProjectWorkflowSettings(input: UpdateProjectWorkflowSettingsInput!): ProjectWorkflowSettings!
    """创建 Automation（仅工作区所有者 / 管理员）。"""
    createAutomation(input: CreateAutomationInput!): Automation!
    """更新 Automation（仅工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateAutomation(input: UpdateAutomationInput!): Automation!
    """删除 Automation（仅工作区所有者 / 管理员）。"""
    deleteAutomation(id: ID!): Boolean!
    """创建出站 Webhook 端点（仅 Human 工作区所有者 / 管理员）；明文 secret 仅在本次响应返回。"""
    createWebhookEndpoint(input: CreateWebhookEndpointInput!): WebhookEndpointSecretPayload!
    """更新出站 Webhook 端点（仅 Human 工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateWebhookEndpoint(input: UpdateWebhookEndpointInput!): WebhookEndpoint!
    """删除出站 Webhook 端点（仅 Human 工作区所有者 / 管理员）。"""
    deleteWebhookEndpoint(id: ID!): Boolean!
    """轮换出站 Webhook 签名 secret（仅 Human 工作区所有者 / 管理员；旧 secret 立即失效，新 secret 仅本次返回）。"""
    rotateWebhookSecret(id: ID!): WebhookEndpointSecretPayload!
    """向出站 Webhook 端点发送测试事件（仅 Human 工作区所有者 / 管理员）。"""
    testWebhookEndpoint(id: ID!): WebhookTestResult!
    """手动重放一条 Webhook 投递记录（创建新记录并立即尝试；端点禁用 / 不存在时拒绝；仅 Human 工作区所有者 / 管理员）。"""
    redeliverWebhookDelivery(id: ID!): WebhookDelivery!
    """创建只读分享链接（Project 或 SavedView；仅 Human 工作区所有者 / 管理员）。"""
    createShareLink(input: CreateShareLinkInput!): ShareLink!
    """撤销只读分享链接（仅 Human 工作区所有者 / 管理员；撤销后公开端点立即返回 404）。"""
    revokeShareLink(id: ID!): ShareLink!
    """轮换只读分享链接 token（旧 token 立即失效；已撤销链接拒绝；仅 Human 工作区所有者 / 管理员）。"""
    rotateShareLinkToken(id: ID!): ShareLink!
    """创建外部 Intake Form（仅 Human 工作区所有者 / 管理员）。"""
    createIntakeForm(input: CreateIntakeFormInput!): IntakeForm!
    """更新外部 Intake Form（仅 Human 工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateIntakeForm(input: UpdateIntakeFormInput!): IntakeForm!
    """删除外部 Intake Form（旧 token 立即失效；仅 Human 工作区所有者 / 管理员）。"""
    deleteIntakeForm(id: ID!): Boolean!
    """新增或更新项目成员角色（工作区 owner/admin 或项目 admin；审计项目成员变更）。"""
    setProjectMember(input: SetProjectMemberInput!): ProjectMember!
    """移除项目成员角色（工作区 owner/admin 或项目 admin）。"""
    removeProjectMember(projectId: ID!, userId: ID!): Boolean!
    """轮换外部 Intake Form token（旧 token 立即失效；仅 Human 工作区所有者 / 管理员）。"""
    rotateIntakeFormToken(id: ID!): IntakeForm!
    """手工补录工时（项目需开启 timeTrackingEnabled；需 TASKS_WRITE + 任务可见）。"""
    createWorklog(input: CreateWorklogInput!): Worklog!
    """编辑工时（仅本人或 Human 工作区 owner/admin；支持 expectedVersion）。"""
    updateWorklog(input: UpdateWorklogInput!): Worklog!
    """删除工时（仅本人或 Human 工作区 owner/admin）。"""
    deleteWorklog(id: ID!): Boolean!
    """开始计时（每用户每工作区最多一个；项目需开启 timeTrackingEnabled）。"""
    startTimer(input: StartTimerInput!): ActiveTimer!
    """停止当前计时并生成 Worklog（无进行中计时器报错）。"""
    stopTimer(input: StopTimerInput): Worklog!
    """取消当前进行中的计时（不生成 Worklog）。"""
    cancelTimer: Boolean!
    """立即运行一次 Automation（仅工作区所有者 / 管理员）。"""
    runAutomation(id: ID!): AgentRunResult!
    """批量更新任务（逐条校验权限与版本；部分失败不阻断其余任务）。"""
    batchUpdateTasks(input: BatchUpdateTasksInput!): BatchUpdateResult!
    """更新工作区 / 项目级 Agent guidance（仅工作区所有者 / 管理员）。"""
    updateAgentGuidance(input: UpdateAgentGuidanceInput!): AgentGuidanceEntry!
    """触发一次敏感数据只读扫描（仅 Human 工作区所有者 / 管理员；不修改内容，只保存脱敏发现）。"""
    scanSensitiveData(maxFindings: Int): SensitiveScanResult!
    """更新敏感数据扫描 allowlist（规则 id / 值哈希忽略；仅 Human 工作区所有者 / 管理员）。"""
    updateSensitiveScanAllowlist(input: SensitiveScanAllowlistInput!): SensitiveScanAllowlist!
    """创建审计日志外部转发配置（仅 Human 工作区所有者 / 管理员；secret 仅本次返回）。"""
    createAuditForwarder(input: CreateAuditForwarderInput!): AuditForwarderSecretPayload!
    """更新审计日志外部转发配置（仅 Human 工作区所有者 / 管理员；重置失败退避）。"""
    updateAuditForwarder(input: UpdateAuditForwarderInput!): AuditForwarder!
    """删除审计日志外部转发配置（仅 Human 工作区所有者 / 管理员）。"""
    deleteAuditForwarder(id: ID!): Boolean!
    """更新当前登录用户的邮件通知偏好（仅本人；默认关闭；审计）。"""
    updateNotificationPreferences(input: UpdateNotificationPreferenceInput!): NotificationPreference!
    """创建 Initiative（仅 Human 工作区所有者 / 管理员；审计）。"""
    createInitiative(input: CreateInitiativeInput!): Initiative!
    """更新 Initiative（仅 Human 工作区所有者 / 管理员；支持 expectedVersion；审计）。"""
    updateInitiative(input: UpdateInitiativeInput!): Initiative!
    """删除 Initiative（仅 Human 工作区所有者 / 管理员；解除子项 parentId，不删除项目）。"""
    deleteInitiative(id: ID!): Boolean!
    """创建外部 MCP connector（仅工作区所有者 / 管理员）。"""
    createMcpConnector(input: CreateMcpConnectorInput!): McpConnector!
    """更新外部 MCP connector（仅工作区所有者 / 管理员；支持 expectedVersion）。"""
    updateMcpConnector(input: UpdateMcpConnectorInput!): McpConnector!
    """删除外部 MCP connector（仅工作区所有者 / 管理员）。"""
    deleteMcpConnector(id: ID!): Boolean!
    """创建知识库文档。"""
    createDocument(input: CreateDocumentInput!): Document!
    """更新文档（支持 expectedVersion 乐观锁，保存版本历史）。"""
    updateDocument(input: UpdateDocumentInput!): Document!
    """删除文档（子文档解除嵌套）。"""
    deleteDocument(id: ID!): Boolean!
    """添加文档评论。"""
    addDocumentComment(documentId: ID!, body: String!): Document!
    """轮换文档分享 token（旧分享链接立即失效）。"""
    rotateDocumentShareToken(id: ID!): Document!
    """恢复到指定历史版本（以该版本内容创建新版本，不删除历史；需写权限与 expectedVersion 乐观锁）。"""
    restoreDocumentVersion(documentId: ID!, version: Int!, expectedVersion: Int): Document!
    """创建文档公开只读链接（仅文档创建者 / 工作区 owner/admin / 项目 admin；private 文档拒绝；审计）。"""
    createDocumentPublicLink(documentId: ID!): Document!
    """轮换文档公开只读 token（旧 token 立即失效；审计）。"""
    rotateDocumentPublicLink(documentId: ID!): Document!
    """撤销文档公开只读链接（旧 token 立即失效；审计）。"""
    revokeDocumentPublicLink(documentId: ID!): Document!
    """同步工作区共享知识源到 LightRAG 索引（增量；force=true 时重建；仅工作区所有者/管理员或 WORKSPACE_WRITE Agent Token）。"""
    ragSync(force: Boolean = false): RagSyncResult!
  }
`
