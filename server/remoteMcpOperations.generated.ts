/**
 * 自动生成文件：由 scripts/generate-remote-mcp-operations.mjs 从 mcp/operations/*.graphql 生成。
 * 请勿手动修改；新增操作后重新运行脚本。
 */
export const REMOTE_MCP_OPERATIONS: ReadonlyArray<{ name: string; source: string }> = [
  {
    "name": "AbandonProjectBranch",
    "source": "mutation AbandonProjectBranch($id: ID!) {\n  abandonProjectBranch(id: $id) {\n    id\n    name\n    kind\n    parentProjectId\n    branch { status updatedAt }\n  }\n}"
  },
  {
    "name": "AcceptMeetingSuggestions",
    "source": "mutation AcceptMeetingSuggestions($input: AcceptMeetingSuggestionsInput!) {\n  acceptMeetingSuggestions(input: $input) {\n    createdTaskIds\n    capture { id title version createdTaskIds acceptedSuggestionIds }\n  }\n}"
  },
  {
    "name": "AcceptTriageTask",
    "source": "mutation AcceptTriageTask($id: ID!) {\n  acceptTriageTask(id: $id) {\n    id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    trackedMinutes\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "ActiveTimer",
    "source": "query ActiveTimer {\n  activeTimer {\n    id\n    workspaceId\n    userId\n    taskId\n    startedAt\n    note\n  }\n}"
  },
  {
    "name": "AddDocumentComment",
    "source": "mutation AddDocumentComment($documentId: ID!, $body: String!) {\n  addDocumentComment(documentId: $documentId, body: $body) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "AddExpertFromTemplate",
    "source": "mutation AddExpertFromTemplate($input: AddExpertFromTemplateInput!) {\n  addExpertFromTemplate(input: $input) {\n    id\n    name\n    avatar\n    description\n    job\n    baseRole\n    model\n    effort\n    tools\n    approvalPolicy\n    skills\n    skillIds\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n    defaultProjectId\n    defaultWorkdir\n    permissions {\n      editRoles\n      useRoles\n    }\n    canCallExpertIds\n    enabled\n    templateId\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n    canUse\n  }\n}"
  },
  {
    "name": "AgentRoles",
    "source": "query AgentRoles {\n  agentRoles {\n    role\n    name\n    description\n    model\n    tools\n  }\n}"
  },
  {
    "name": "AgentRunEvents",
    "source": "query AgentRunEvents($runId: ID!, $afterSeq: Int) {\n  agentRunEvents(runId: $runId, afterSeq: $afterSeq) {\n    runId\n    taskId\n    role\n    type\n    activityType\n    message\n    model\n    delta\n    error\n    inputTokens\n    outputTokens\n    durationMs\n    seq\n    durable\n    resyncRequired\n    stepIndex\n    toolName\n    lifecycleState\n    reason\n    createdAt\n  }\n}"
  },
  {
    "name": "AgentRunTrace",
    "source": "query AgentRunTrace($runId: ID!, $limit: Int) {\n  agentRunTrace(runId: $runId, limit: $limit) {\n    runId\n    traceId\n    totalSpans\n    truncated\n    limit\n    spans {\n      spanId\n      parentSpanId\n      name\n      spanType\n      startedAt\n      endedAt\n      durationMs\n      model\n      provider\n    }\n  }\n}"
  },
  {
    "name": "AgentRuns",
    "source": "query AgentRuns($taskId: ID, $limit: Int) {\n  agentRuns(taskId: $taskId, limit: $limit) {\n    runId\n    taskId\n    role\n    actorName\n    model\n    status\n    startedAt\n    endedAt\n    durationMs\n    inputTokens\n    outputTokens\n    totalTokens\n    traceId\n    spanId\n    resourceId\n    threadId\n    changedFiles\n    error\n    memoId\n    submissionId\n    reviewId\n  }\n}"
  },
  {
    "name": "ApproveMergeRequest",
    "source": "mutation ApproveMergeRequest($id: ID!, $comment: String, $expectedVersion: Int) {\n  approveMergeRequest(id: $id, comment: $comment, expectedVersion: $expectedVersion) {\n    id\n    status\n    approvals { actorId at comment }\n    version\n  }\n}"
  },
  {
    "name": "BatchUpdateTasks",
    "source": "mutation BatchUpdateTasks($input: BatchUpdateTasksInput!) {\n  batchUpdateTasks(input: $input) {\n    updated {\n      id\n      title\n      status\n      priority\n      assigneeId\n      projectId\n      proposalId\n      tags\n      version\n    }\n    failed { id error }\n  }\n}"
  },
  {
    "name": "CancelAgentRun",
    "source": "mutation CancelAgentRun($runId: ID!) {\n  cancelAgentRun(runId: $runId)\n}"
  },
  {
    "name": "CancelTimer",
    "source": "mutation CancelTimer {\n  cancelTimer\n}"
  },
  {
    "name": "ClaimTask",
    "source": "mutation ClaimTask($id: ID!) {\n  claimTask(id: $id) {\n    id\n    title\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    claimedBy\n    claimedAt\n    completedAt\n    version\n    trackedMinutes\n    updatedAt\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "ClipReference",
    "source": "mutation ClipReference($id: ID!) {\n  clipReference(id: $id) {\n    id\n    projectId\n    content\n    url\n    category\n    tags\n    note\n    status\n    snapshot {\n      status\n      title\n      finalUrl\n      fetchedAt\n      bytes\n      hash\n      error\n      contentUrl\n    }\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "CompareBranchProjectConfig",
    "source": "query CompareBranchProjectConfig($sourceBranchId: ID!) {\n  compareBranchProjectConfig(sourceBranchId: $sourceBranchId) {\n    sourceBranchId\n    targetProjectId\n    entries { path branchValue mainValue }\n  }\n}"
  },
  {
    "name": "CompleteCycle",
    "source": "mutation CompleteCycle($id: ID!, $migrateToCycleId: ID, $expectedVersion: Int) {\n  completeCycle(id: $id, migrateToCycleId: $migrateToCycleId, expectedVersion: $expectedVersion) {\n    id\n    projectId\n    title\n    status\n    version\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateArea",
    "source": "mutation CreateArea($name: String!) {\n  createArea(name: $name) {\n    id\n    name\n    createdAt\n  }\n}"
  },
  {
    "name": "CreateAutomation",
    "source": "mutation CreateAutomation($input: CreateAutomationInput!) {\n  createAutomation(input: $input) {\n    id\n    name\n    description\n    projectId\n    enabled\n    role\n    expertId\n    instructions\n    aiStep { action outputTarget fieldId }\n    version\n    createdBy\n    createdAt\n    updatedAt\n    lastRunAt\n    lastRunId\n    lastScheduledFor\n    trigger { type cron timezone event filters { projectId fromStatus toStatus priority tag } }\n    capabilities { allowedTools approvalPolicy allowedModels }\n  }\n}"
  },
  {
    "name": "CreateCycle",
    "source": "mutation CreateCycle($input: CreateCycleInput!) {\n  createCycle(input: $input) {\n    id\n    projectId\n    title\n    description\n    startDate\n    endDate\n    status\n    leadId\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateDashboard",
    "source": "mutation CreateDashboard($input: CreateDashboardInput!) {\n  createDashboard(input: $input) {\n    id name description projectId createdBy createdAt updatedAt version\n    widgets { id title type metric groupBy projectId }\n  }\n}"
  },
  {
    "name": "CreateDecisionEvidence",
    "source": "mutation CreateDecisionEvidence($input: CreateDecisionEvidenceInput!) {\n  createDecisionEvidence(input: $input) {\n      id\n      workspaceId\n      taskId\n      runId\n      role\n      actorName\n      modelId\n      seqStart\n      seqEnd\n      kind\n      title\n      claim\n      alternatives { option rejectedReason }\n      evidence { kind ref label excerpt contentHash semanticLinkConfirmedBy strength verifiedBy observedAt }\n      uncertainty { source level remediable action note }\n      impact { reversibility blastRadius touches }\n      verification { question method status checkedBy checkedAt }\n      provenance { assertedBy generator modelId promptVersion }\n      crossRoleConfirmations { role runId verdict note }\n      surfaced\n      surfacedReason\n      humanVerdict\n      humanNote\n      version\n      createdAt\n      updatedAt\n  }\n}"
  },
  {
    "name": "CreateDocument",
    "source": "mutation CreateDocument($input: CreateDocumentInput!) {\n  createDocument(input: $input) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "CreateDocumentPublicLink",
    "source": "mutation CreateDocumentPublicLink($documentId: ID!) {\n  createDocumentPublicLink(documentId: $documentId) {\n    id title version publicShareToken publicShareCreatedAt publicShareCreatedBy publicShareViewCount publicShareLastViewedAt\n  }\n}"
  },
  {
    "name": "CreateExpert",
    "source": "mutation CreateExpert($input: CreateExpertInput!) {\n  createExpert(input: $input) {\n    id\n    name\n    avatar\n    description\n    job\n    baseRole\n    model\n    effort\n    tools\n    approvalPolicy\n    skills\n    skillIds\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n    defaultProjectId\n    defaultWorkdir\n    permissions {\n      editRoles\n      useRoles\n    }\n    canCallExpertIds\n    enabled\n    templateId\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n    canUse\n  }\n}"
  },
  {
    "name": "CreateGoal",
    "source": "mutation CreateGoal($input: CreateGoalInput!) {\n  createGoal(input: $input) {\n    id title description status priority ownerId periodStart periodEnd parentId\n    projectIds milestoneIds initiativeIds progress createdAt updatedAt version\n    keyResults { id title current target unit percent }\n  }\n}"
  },
  {
    "name": "CreateInitiative",
    "source": "mutation CreateInitiative($input: CreateInitiativeInput!) {\n  createInitiative(input: $input) { id title description status priority ownerId targetDate projectIds parentId version createdAt updatedAt createdBy projects { id name } }\n}"
  },
  {
    "name": "CreateIntakeForm",
    "source": "mutation CreateIntakeForm($input: CreateIntakeFormInput!) {\n  createIntakeForm(input: $input) {\n    id\n    workspaceId\n    projectId\n    token\n    title\n    description\n    fields {\n      key\n      label\n      type\n      required\n      placeholder\n      options\n      maxLength\n    }\n    enabled\n    turnstileRequired\n    createdAt\n    createdBy\n    updatedAt\n    version\n    submitCount\n    lastSubmittedAt\n  }\n}"
  },
  {
    "name": "CreateMcpConnector",
    "source": "mutation CreateMcpConnector($input: CreateMcpConnectorInput!) {\n  createMcpConnector(input: $input) {\n    id\n    name\n    url\n    description\n    enabled\n    allowedTools\n    readOnly\n    approvalPolicy\n    allowedRoles\n    credentialPolicy\n    credentialEnvVar\n    createdAt\n    updatedAt\n    version\n    createdBy\n  }\n}"
  },
  {
    "name": "CreateMemo",
    "source": "mutation CreateMemo($input: MemoCreateInput!) {\n  createMemo(input: $input) {\n    id\n    taskId\n    title\n    summary\n    actor {\n      kind\n      name\n      modelId\n    }\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateMemory",
    "source": "mutation CreateMemory($input: CreateMemoryInput!) {\n  createMemory(input: $input) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    provenance {\n      sourceType\n      sourceActor {\n        kind\n        name\n        modelId\n      }\n      sourceTaskId\n      sourceRunId\n      sourceActivityId\n      sourceUri\n    }\n    createdBy\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "CreateMergeRequest",
    "source": "mutation CreateMergeRequest($input: CreateMergeRequestInput!) {\n  createMergeRequest(input: $input) {\n    id\n    sourceBranchId\n    targetProjectId\n    title\n    status\n    version\n    diff {\n      addedTasks { taskId title }\n      modifiedTasks { taskId title fields { field } }\n      conflicts { taskId field resolved }\n    }\n  }\n}"
  },
  {
    "name": "CreateMilestone",
    "source": "mutation CreateMilestone($input: CreateMilestoneInput!) {\n  createMilestone(input: $input) {\n    id\n    projectId\n    title\n    description\n    targetDate\n    order\n    version\n  }\n}"
  },
  {
    "name": "CreateModule",
    "source": "mutation CreateModule($input: CreateModuleInput!) {\n  createModule(input: $input) {\n    id\n    projectId\n    title\n    description\n    leadId\n    memberIds\n    status\n    startDate\n    targetDate\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "CreateProject",
    "source": "mutation CreateProject($input: CreateProjectInput!) {\n  createProject(input: $input) {\n    id\n    name\n    areaId\n    description\n    createdAt\n  }\n}"
  },
  {
    "name": "CreateProjectBranch",
    "source": "mutation CreateProjectBranch($input: CreateProjectBranchInput!) {\n  createProjectBranch(input: $input) {\n    id\n    name\n    kind\n    parentProjectId\n    uri\n    branch {\n      name\n      slug\n      status\n      purpose\n      proposalId\n      baseRevisionId\n      baseRevisionHash\n    }\n  }\n}"
  },
  {
    "name": "CreateProjectCustomField",
    "source": "mutation CreateProjectCustomField($input: CreateProjectCustomFieldInput!) {\n  createProjectCustomField(input: $input) {\n    id\n    projectId\n    name\n    type\n    options\n    required\n    defaultValue\n    appliesToTypeIds\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateProjectFromTemplate",
    "source": "mutation CreateProjectFromTemplate($input: CreateProjectFromTemplateInput!) {\n  createProjectFromTemplate(input: $input) {\n    project { id name areaId description overview estimateSystem kind createdAt }\n    importResult\n  }\n}"
  },
  {
    "name": "CreateProjectUpdate",
    "source": "mutation CreateProjectUpdate($input: CreateProjectUpdateInput!) {\n  createProjectUpdate(input: $input) {\n    id\n    projectId\n    health\n    body\n    authorId\n    authorName\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "CreateProposal",
    "source": "mutation CreateProposal($input: CreateProposalInput!) {\n  createProposal(input: $input) {\n    id\n    projectId\n    title\n    goal\n    status\n    parentId\n    createdAt\n    updatedAt\n    version\n    uri\n  }\n}"
  },
  {
    "name": "CreateRecord",
    "source": "mutation CreateRecord($input: CreateRecordInput!) {\n  createRecord(input: $input) { id tableId values createdAt updatedAt version }\n}"
  },
  {
    "name": "CreateRecordTable",
    "source": "mutation CreateRecordTable($input: CreateRecordTableInput!) {\n  createRecordTable(input: $input) { id name description fields { id name type options required } createdAt updatedAt version }\n}"
  },
  {
    "name": "CreateReference",
    "source": "mutation CreateReference($input: CreateReferenceInput!) {\n  createReference(input: $input) {\n    id\n    projectId\n    content\n    url\n    category\n    tags\n    note\n    status\n    snapshot {\n      status\n      title\n      finalUrl\n      fetchedAt\n      bytes\n      hash\n      error\n      contentUrl\n    }\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "CreateRetroEntry",
    "source": "mutation CreateRetroEntry($input: CreateRetroEntryInput!) {\n  createRetroEntry(input: $input) {\n    id\n    projectId\n    title\n    phase\n    kind\n    background\n    cause\n    conclusion\n    links\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "CreateReview",
    "source": "mutation CreateReview($input: ReviewCreateInput!) {\n  createReview(input: $input) {\n    id\n    taskId\n    actor {\n      kind\n      name\n      modelId\n    }\n    rating\n    kind\n    summary\n    createdAt\n  }\n}"
  },
  {
    "name": "CreateRule",
    "source": "mutation CreateRule($input: CreateRuleInput!) {\n  createRule(input: $input) {\n    id name description projectId enabled templateId createdBy createdAt updatedAt version\n    trigger { event fromStatus toStatus priority tag }\n    conditions { statuses priorities tags projectId query }\n    actions { type value fieldId fieldValue }\n  }\n}"
  },
  {
    "name": "CreateRuleFromTemplate",
    "source": "mutation CreateRuleFromTemplate($input: CreateRuleFromTemplateInput!) {\n  createRuleFromTemplate(input: $input) {\n    id name description projectId enabled templateId createdBy createdAt updatedAt version\n    trigger { event fromStatus toStatus priority tag }\n    conditions { statuses priorities tags projectId query }\n    actions { type value fieldId fieldValue }\n  }\n}"
  },
  {
    "name": "CreateSavedView",
    "source": "mutation CreateSavedView($input: CreateSavedViewInput!) {\n  createSavedView(input: $input) {\n    id\n    scope\n    projectId\n    name\n    description\n    groupBy\n    sortBy\n    sortDirection\n    layout\n    isShared\n    pinned\n    version\n  }\n}"
  },
  {
    "name": "CreateShareLink",
    "source": "mutation CreateShareLink($input: CreateShareLinkInput!) {\n  createShareLink(input: $input) {\n    id\n    workspaceId\n    resourceKind\n    resourceId\n    token\n    expiresAt\n    revokedAt\n    createdAt\n    createdBy\n    lastViewedAt\n    viewCount\n    active\n  }\n}"
  },
  {
    "name": "CreateSkill",
    "source": "mutation CreateSkill($input: CreateSkillInput!) {\n  createSkill(input: $input) {\n    id\n    workspaceId\n    projectId\n    name\n    description\n    instructions\n    enabled\n    version\n    createdBy\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateSubmission",
    "source": "mutation CreateSubmission($input: SubmissionCreateInput!) {\n  createSubmission(input: $input) {\n    id\n    taskId\n    actor {\n      kind\n      name\n      modelId\n    }\n    hash\n    machine\n    note\n    createdAt\n  }\n}"
  },
  {
    "name": "CreateTask",
    "source": "mutation CreateTask($input: CreateTaskInput!) {\n  createTask(input: $input) {\n    id\n    title\n    notes\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    cycleId\n    moduleIds\n    typeId\n    customFields\n    estimate\n    trackedMinutes\n    dueDate\n    tags\n    pinned\n    createdAt\n    assigneeId\n    reporterId\n    version\n    updatedAt\n    blockedBy\n    blockers\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "CreateTaskComment",
    "source": "mutation CreateTaskComment($input: CreateTaskCommentInput!) {\n  createTaskComment(input: $input) {\n    id\n    taskId\n    parentCommentId\n    authorId\n    authorKind\n    authorName\n    body\n    mentions\n    version\n    createdAt\n    updatedAt\n    deletedAt\n  }\n}"
  },
  {
    "name": "CreateTaskRecurrence",
    "source": "mutation CreateTaskRecurrence($input: CreateTaskRecurrenceInput!) {\n  createTaskRecurrence(input: $input) {\n    id name cron timezone frequency enabled nextRunAt lastRunAt lastCreatedTaskId createdBy createdAt updatedAt version\n    template { title notes projectId priority tags assigneeId }\n  }\n}"
  },
  {
    "name": "CreateTaskRelation",
    "source": "mutation CreateTaskRelation($input: CreateTaskRelationInput!) {\n  createTaskRelation(input: $input) {\n    id\n    taskId\n    relatedTaskId\n    type\n    direction\n    createdBy\n    createdAt\n  }\n}"
  },
  {
    "name": "CreateTaskType",
    "source": "mutation CreateTaskType($input: CreateTaskTypeInput!) {\n  createTaskType(input: $input) {\n    id\n    projectId\n    name\n    icon\n    color\n    isDefault\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateTriageRule",
    "source": "mutation CreateTriageRule($input: CreateTriageRuleInput!) {\n  createTriageRule(input: $input) {\n    id\n    name\n    description\n    enabled\n    order\n    version\n    conditions { origins priorities tags keywords projectId }\n    actions { assigneeId addTags priority projectId expertId }\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "CreateWebhookEndpoint",
    "source": "mutation CreateWebhookEndpoint($input: CreateWebhookEndpointInput!) {\n  createWebhookEndpoint(input: $input) {\n    secret\n    endpoint {\n      id\n      workspaceId\n      name\n      url\n      events\n      projectIds\n      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }\n      enabled\n      createdAt\n      updatedAt\n      createdBy\n      version\n    }\n  }\n}"
  },
  {
    "name": "CreateWorklog",
    "source": "mutation CreateWorklog($input: CreateWorklogInput!) {\n  createWorklog(input: $input) {\n    id\n    workspaceId\n    taskId\n    userId\n    startedAt\n    endedAt\n    durationMinutes\n    note\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "DashboardData",
    "source": "query DashboardData($id: ID!) {\n  dashboardData(id: $id) {\n    generatedAt dashboardId name\n    widgets { widgetId title type metric groupBy total series { label value } }\n  }\n}"
  },
  {
    "name": "Dashboards",
    "source": "query Dashboards($projectId: ID) {\n  dashboards(projectId: $projectId) {\n    id name description projectId createdBy createdAt updatedAt version\n    widgets { id title type metric groupBy projectId }\n  }\n}"
  },
  {
    "name": "DeclineTriageTask",
    "source": "mutation DeclineTriageTask($id: ID!, $reason: String!) {\n  declineTriageTask(id: $id, reason: $reason) {\n    id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    trackedMinutes\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "DeleteActivity",
    "source": "mutation DeleteActivity($kind: ActivityKind!, $id: ID!) {\n  deleteActivity(kind: $kind, id: $id)\n}"
  },
  {
    "name": "DeleteAttachment",
    "source": "mutation DeleteAttachment($id: ID!) {\n  deleteAttachment(id: $id)\n}"
  },
  {
    "name": "DeleteAutomation",
    "source": "mutation DeleteAutomation($id: ID!) {\n  deleteAutomation(id: $id)\n}"
  },
  {
    "name": "DeleteCycle",
    "source": "mutation DeleteCycle($id: ID!) {\n  deleteCycle(id: $id)\n}"
  },
  {
    "name": "DeleteDashboard",
    "source": "mutation DeleteDashboard($id: ID!) { deleteDashboard(id: $id) }"
  },
  {
    "name": "DeleteDocument",
    "source": "mutation DeleteDocument($id: ID!) {\n  deleteDocument(id: $id)\n}"
  },
  {
    "name": "DeleteExpert",
    "source": "mutation DeleteExpert($id: ID!) {\n  deleteExpert(id: $id)\n}"
  },
  {
    "name": "DeleteGoal",
    "source": "mutation DeleteGoal($id: ID!) {\n  deleteGoal(id: $id)\n}"
  },
  {
    "name": "DeleteInitiative",
    "source": "mutation DeleteInitiative($id: ID!) { deleteInitiative(id: $id) }"
  },
  {
    "name": "DeleteIntakeForm",
    "source": "mutation DeleteIntakeForm($id: ID!) {\n  deleteIntakeForm(id: $id)\n}"
  },
  {
    "name": "DeleteMcpConnector",
    "source": "mutation DeleteMcpConnector($id: ID!) {\n  deleteMcpConnector(id: $id)\n}"
  },
  {
    "name": "DeleteMemory",
    "source": "mutation DeleteMemory($id: ID!) {\n  deleteMemory(id: $id)\n}"
  },
  {
    "name": "DeleteMilestone",
    "source": "mutation DeleteMilestone($id: ID!) {\n  deleteMilestone(id: $id)\n}"
  },
  {
    "name": "DeleteModule",
    "source": "mutation DeleteModule($id: ID!) {\n  deleteModule(id: $id)\n}"
  },
  {
    "name": "DeleteProjectCustomField",
    "source": "mutation DeleteProjectCustomField($id: ID!) {\n  deleteProjectCustomField(id: $id)\n}"
  },
  {
    "name": "DeleteProjectUpdate",
    "source": "mutation DeleteProjectUpdate($id: ID!) {\n  deleteProjectUpdate(id: $id)\n}"
  },
  {
    "name": "DeleteProposal",
    "source": "mutation DeleteProposal($id: ID!) {\n  deleteProposal(id: $id)\n}"
  },
  {
    "name": "DeleteReference",
    "source": "mutation DeleteReference($id: ID!) {\n  deleteReference(id: $id)\n}"
  },
  {
    "name": "DeleteRetroEntry",
    "source": "mutation DeleteRetroEntry($id: ID!) {\n  deleteRetroEntry(id: $id)\n}"
  },
  {
    "name": "DeleteRule",
    "source": "mutation DeleteRule($id: ID!) { deleteRule(id: $id) }"
  },
  {
    "name": "DeleteSavedView",
    "source": "mutation DeleteSavedView($id: ID!) {\n  deleteSavedView(id: $id)\n}"
  },
  {
    "name": "DeleteSkill",
    "source": "mutation DeleteSkill($id: ID!) {\n  deleteSkill(id: $id)\n}"
  },
  {
    "name": "DeleteTask",
    "source": "mutation DeleteTask($id: ID!) {\n  deleteTask(id: $id)\n}"
  },
  {
    "name": "DeleteTaskComment",
    "source": "mutation DeleteTaskComment($id: ID!, $expectedVersion: Int) {\n  deleteTaskComment(id: $id, expectedVersion: $expectedVersion)\n}"
  },
  {
    "name": "DeleteTaskRecurrence",
    "source": "mutation DeleteTaskRecurrence($id: ID!) { deleteTaskRecurrence(id: $id) }"
  },
  {
    "name": "DeleteTaskRelation",
    "source": "mutation DeleteTaskRelation($id: ID!) {\n  deleteTaskRelation(id: $id)\n}"
  },
  {
    "name": "DeleteTaskType",
    "source": "mutation DeleteTaskType($id: ID!) {\n  deleteTaskType(id: $id)\n}"
  },
  {
    "name": "DeleteTriageRule",
    "source": "mutation DeleteTriageRule($id: ID!) {\n  deleteTriageRule(id: $id)\n}"
  },
  {
    "name": "DeleteWebhookEndpoint",
    "source": "mutation DeleteWebhookEndpoint($id: ID!) {\n  deleteWebhookEndpoint(id: $id)\n}"
  },
  {
    "name": "DeleteWorklog",
    "source": "mutation DeleteWorklog($id: ID!) {\n  deleteWorklog(id: $id)\n}"
  },
  {
    "name": "DocumentDiff",
    "source": "query DocumentDiff($documentId: ID!, $fromVersion: Int!, $toVersion: Int!) {\n  documentDiff(documentId: $documentId, fromVersion: $fromVersion, toVersion: $toVersion) {\n    documentId\n    fromVersion\n    toVersion\n    additions\n    deletions\n    unchanged\n    lines { type oldLine newLine text }\n  }\n}"
  },
  {
    "name": "DocumentExport",
    "source": "query DocumentExport($documentId: ID!, $format: DocumentExportFormat) {\n  documentExport(documentId: $documentId, format: $format) {\n    documentId\n    format\n    filename\n    contentType\n    content\n  }\n}"
  },
  {
    "name": "DocumentTemplates",
    "source": "query DocumentTemplates {\n  documentTemplates { id name description title body }\n}"
  },
  {
    "name": "ExportAuditLog",
    "source": "query ExportAuditLog($format: AuditExportFormat!, $filter: AuditFilterInput) {\n  exportAuditLog(format: $format, filter: $filter)\n}"
  },
  {
    "name": "ExportProjectConfig",
    "source": "query ExportProjectConfig($projectId: ID!) {\n  exportProjectConfig(projectId: $projectId) {\n    projectId\n    schemaVersion\n    config\n    yaml\n    json\n  }\n}"
  },
  {
    "name": "ExportUsageCsv",
    "source": "query ExportUsageCsv($filter: UsageFilterInput) {\n  exportUsageCsv(filter: $filter)\n}"
  },
  {
    "name": "ExportWorklogsCsv",
    "source": "query ExportWorklogsCsv($filter: WorklogFilterInput) {\n  exportWorklogsCsv(filter: $filter)\n}"
  },
  {
    "name": "ExtractMeetingCapture",
    "source": "mutation ExtractMeetingCapture($input: ExtractMeetingCaptureInput!) {\n  extractMeetingCapture(input: $input) {\n    id projectId title transcript createdBy createdAt updatedAt version createdTaskIds acceptedSuggestionIds\n    suggestions { id title notes priority assigneeHint sourceLine }\n  }\n}"
  },
  {
    "name": "GetActivity",
    "source": "query GetActivity($taskId: ID!) {\n  activity(taskId: $taskId) {\n    memos {\n      id\n      taskId\n      title\n      summary\n      actor {\n        kind\n        name\n        modelId\n      }\n      createdAt\n      updatedAt\n    }\n    submissions {\n      id\n      taskId\n      actor {\n        kind\n        name\n        modelId\n      }\n      hash\n      machine\n      note\n      createdAt\n    }\n    reviews {\n      id\n      taskId\n      actor {\n        kind\n        name\n        modelId\n      }\n      rating\n      kind\n      summary\n      createdAt\n    }\n  }\n}"
  },
  {
    "name": "GetAgentGuidance",
    "source": "query GetAgentGuidance($projectId: ID) {\n  agentGuidance(projectId: $projectId) {\n    workspace { scope\n    projectId\n    body\n    version\n    updatedBy\n    updatedAt\n    history { version body updatedBy updatedAt } }\n    project { scope\n    projectId\n    body\n    version\n    updatedBy\n    updatedAt\n    history { version body updatedBy updatedAt } }\n    effective { body source version updatedBy updatedAt }\n  }\n}"
  },
  {
    "name": "GetAgentRun",
    "source": "query GetAgentRun($runId: ID!) {\n  agentRun(runId: $runId) {\n    runId\n    taskId\n    projectId\n    workspaceId\n    role\n    actorName\n    model\n    status\n    lifecycleState\n    transitions {\n      from\n      to\n      at\n      reason\n      actor\n      detail\n    }\n    startedAt\n    endedAt\n    durationMs\n    inputTokens\n    outputTokens\n    totalTokens\n    traceId\n    spanId\n    resourceId\n    threadId\n    changedFiles\n    error\n    failureCategory\n    errorSummary\n    memoId\n    submissionId\n    reviewId\n    previousRunId\n    retriedBy\n    retryable\n    orphanedAt\n    roleTemplateVersion\n    modelSource\n    policySnapshot\n  }\n}"
  },
  {
    "name": "GetAutomation",
    "source": "query GetAutomation($id: ID!) {\n  automation(id: $id) {\n    id\n    name\n    description\n    projectId\n    enabled\n    role\n    expertId\n    instructions\n    aiStep { action outputTarget fieldId }\n    version\n    createdBy\n    createdAt\n    updatedAt\n    lastRunAt\n    lastRunId\n    lastScheduledFor\n    trigger { type cron timezone event filters { projectId fromStatus toStatus priority tag } }\n    capabilities { allowedTools approvalPolicy allowedModels }\n  }\n}"
  },
  {
    "name": "GetCycle",
    "source": "query GetCycle($id: ID!) {\n  cycle(id: $id) {\n    id\n    projectId\n    title\n    description\n    startDate\n    endDate\n    status\n    leadId\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "GetDashboard",
    "source": "query GetDashboard($id: ID!) {\n  dashboard(id: $id) {\n    id name description projectId createdBy createdAt updatedAt version\n    widgets { id title type metric groupBy projectId }\n  }\n}"
  },
  {
    "name": "GetDocument",
    "source": "query GetDocument($id: ID!) {\n  document(id: $id) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "GetDocumentByShareToken",
    "source": "query GetDocumentByShareToken($token: String!) {\n  documentByShareToken(token: $token) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "GetEntityBacklinks",
    "source": "query GetEntityBacklinks($uri: String, $kind: String, $id: ID, $linkType: EntityLinkType) {\n  entityBacklinks(uri: $uri, kind: $kind, id: $id, linkType: $linkType) {\n    id\n    fromUri\n    toUri\n    linkType\n    origin\n    excerpt\n    source {\n      uri\n      kind\n      id\n      title\n      summary\n      exists\n      dangling\n      webPath\n    projectBranch { projectId mainProjectId branchId name slug status gitBranch }\n    }\n    target {\n      uri\n      kind\n      id\n      title\n      summary\n      exists\n      dangling\n      webPath\n    projectBranch { projectId mainProjectId branchId name slug status gitBranch }\n    }\n  }\n}"
  },
  {
    "name": "GetEntityLinks",
    "source": "query GetEntityLinks($uri: String, $kind: String, $id: ID, $linkType: EntityLinkType) {\n  entityLinks(uri: $uri, kind: $kind, id: $id, linkType: $linkType) {\n    id\n    fromUri\n    toUri\n    linkType\n    origin\n    excerpt\n    source {\n      uri\n      kind\n      id\n      title\n      summary\n      exists\n      dangling\n      webPath\n    projectBranch { projectId mainProjectId branchId name slug status gitBranch }\n    }\n    target {\n      uri\n      kind\n      id\n      title\n      summary\n      exists\n      dangling\n      webPath\n    projectBranch { projectId mainProjectId branchId name slug status gitBranch }\n    }\n  }\n}"
  },
  {
    "name": "GetExpert",
    "source": "query GetExpert($id: ID!) {\n  expert(id: $id) {\n    id\n    name\n    avatar\n    description\n    job\n    baseRole\n    model\n    effort\n    tools\n    approvalPolicy\n    skills\n    skillIds\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n    defaultProjectId\n    defaultWorkdir\n    permissions {\n      editRoles\n      useRoles\n    }\n    canCallExpertIds\n    enabled\n    templateId\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n    canUse\n  }\n}"
  },
  {
    "name": "GetGoal",
    "source": "query GetGoal($id: ID!) {\n  goal(id: $id) {\n    id title description status priority ownerId periodStart periodEnd parentId\n    projectIds milestoneIds initiativeIds progress createdAt updatedAt version\n    keyResults { id title current target unit percent }\n  }\n}"
  },
  {
    "name": "GetInitiative",
    "source": "query GetInitiative($id: ID!) {\n  initiative(id: $id) { id title description status priority ownerId targetDate projectIds parentId version createdAt updatedAt createdBy projects { id name } }\n}"
  },
  {
    "name": "GetInsights",
    "source": "query GetInsights($filter: TaskViewFiltersInput) {\n  insights(filter: $filter) {\n    total\n    open\n    inProgress\n    review\n    completed\n    pending\n    blocked\n    overdue\n    completionRate\n    avgLeadTimeHours\n    avgCycleTimeHours\n    avgReviewWaitHours\n    byStatus { status count }\n    byPriority { priority count }\n    byDelegate { key label kind count completed inProgress }\n    byAssignee { key count completed }\n  }\n}"
  },
  {
    "name": "GetIntakeForm",
    "source": "query GetIntakeForm($id: ID!) {\n  intakeForm(id: $id) {\n    id\n    workspaceId\n    projectId\n    token\n    title\n    description\n    fields {\n      key\n      label\n      type\n      required\n      placeholder\n      options\n      maxLength\n    }\n    enabled\n    turnstileRequired\n    createdAt\n    createdBy\n    updatedAt\n    version\n    submitCount\n    lastSubmittedAt\n  }\n}"
  },
  {
    "name": "GetMcpConnector",
    "source": "query GetMcpConnector($id: ID!) {\n  mcpConnector(id: $id) {\n    id\n    name\n    url\n    description\n    enabled\n    allowedTools\n    readOnly\n    approvalPolicy\n    allowedRoles\n    credentialPolicy\n    credentialEnvVar\n    createdAt\n    updatedAt\n    version\n    createdBy\n  }\n}"
  },
  {
    "name": "GetMemory",
    "source": "query GetMemory($id: ID!) {\n  memory(id: $id) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    provenance {\n      sourceType\n      sourceActor {\n        kind\n        name\n        modelId\n      }\n      sourceTaskId\n      sourceRunId\n      sourceActivityId\n      sourceUri\n    }\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n  }\n}"
  },
  {
    "name": "GetMergeDiff",
    "source": "query GetMergeDiff($branchId: ID!) {\n  projectBranchDiff(branchId: $branchId) {\n    addedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n    modifiedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n    removedTasks\n    conflicts {\n      taskId\n      originTaskId\n      title\n      field\n      baseValue\n      mainValue\n      branchValue\n      resolved\n      resolution\n      resolutionValue\n    }\n  }\n}"
  },
  {
    "name": "GetMergeRequest",
    "source": "query GetMergeRequest($id: ID!) {\n  mergeRequest(id: $id) {\n    id\n    sourceBranchId\n    targetProjectId\n    title\n    description\n    baseRevisionId\n    targetRevisionId\n    status\n    createdBy\n    approvals { actorId at comment }\n    diff {\n      addedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n      modifiedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n      removedTasks\n      conflicts {\n        taskId\n        originTaskId\n        title\n        field\n        baseValue\n        mainValue\n        branchValue\n        resolved\n        resolution\n        resolutionValue\n      }\n    }\n    mergedBy\n    mergedAt\n    rejectedBy\n    rejectedAt\n    rejectReason\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetModule",
    "source": "query GetModule($id: ID!) {\n  module(id: $id) {\n    id\n    projectId\n    title\n    description\n    leadId\n    memberIds\n    status\n    startDate\n    targetDate\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "GetProjectCustomField",
    "source": "query GetProjectCustomField($id: ID!) {\n  projectCustomField(id: $id) {\n    id\n    projectId\n    name\n    type\n    options\n    required\n    defaultValue\n    appliesToTypeIds\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetProjectTemplate",
    "source": "query GetProjectTemplate($id: String!) {\n  projectTemplate(id: $id) {\n    template {\n      id\n      name\n      category\n      icon\n      description\n      highlights\n      estimateSystem\n      starterTaskCount\n      savedViewCount\n      skillCount\n      workflowSummary\n    }\n    yaml\n    json\n  }\n}"
  },
  {
    "name": "GetProjectUpdateDraft",
    "source": "query GetProjectUpdateDraft($projectId: ID!) {\n  projectUpdateDraft(projectId: $projectId) {\n    projectId\n    health\n    body\n    highlights\n    generatedAt\n    source\n    stats\n  }\n}"
  },
  {
    "name": "GetProjectUpdateReminder",
    "source": "query GetProjectUpdateReminder($projectId: ID!) {\n  projectUpdateReminder(projectId: $projectId) {\n    projectId\n    enabled\n    cron\n    timezone\n    lastReminderKey\n    lastRemindedAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetProjectWorkflowSettings",
    "source": "query GetProjectWorkflowSettings($projectId: ID!) {\n  projectWorkflowSettings(projectId: $projectId) {\n    projectId\n    triageEnabled\n    autoCompleteChildrenOnParentDone\n    autoCompleteParentOnAllChildrenDone\n    timeTrackingEnabled\n    statusDisplay { status category label color order }\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "GetProposal",
    "source": "query GetProposal($id: ID!) {\n  proposal(id: $id) {\n    id\n    projectId\n    title\n    goal\n    status\n    parentId\n    createdAt\n    updatedAt\n    version\n    uri\n  }\n}"
  },
  {
    "name": "GetResearch",
    "source": "query GetResearch($id: ID!) {\n  researchReport(id: $id) {\n    id\n    title\n    summary\n    file\n    createdAt\n    uri\n    bodyUrl\n  }\n}"
  },
  {
    "name": "GetSkill",
    "source": "query GetSkill($id: ID!) {\n  skill(id: $id) {\n    id\n    workspaceId\n    projectId\n    name\n    description\n    instructions\n    enabled\n    version\n    createdBy\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetTask",
    "source": "query GetTask($id: ID!) {\n  task(id: $id) {\n    id\n    title\n    notes\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    cycleId\n    moduleIds\n    typeId\n    customFields\n    estimate\n    trackedMinutes\n    reviewStatus\n    reviewedBy {\n      kind\n      name\n      modelId\n    }\n    reviewedAt\n    reviewCommit\n    dueDate\n    tags\n    pinned\n    createdAt\n    completedAt\n    assigneeId\n    reporterId\n    version\n    updatedAt\n    claimedBy\n    claimedAt\n    blockedBy\n    blockers\n    engagement {\n      humanClicks\n      humanReads\n      agentClicks\n      agentReads\n    }\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "GetTaskAcceptances",
    "source": "query GetTaskAcceptances($taskId: ID!) {\n  taskAcceptances(taskId: $taskId) {\n    id\n    taskId\n    conclusion\n    comment\n    evidence\n    commit\n    reviewer {\n      kind\n      name\n      modelId\n    }\n    createdAt\n  }\n}"
  },
  {
    "name": "GetTaskAgentSession",
    "source": "query GetTaskAgentSession($taskId: ID!) {\n  taskAgentSession(taskId: $taskId) {\n    taskId\n    state\n    activeRunId\n    delegate {\n      kind\n      id\n      name\n      modelId\n    }\n    latestRun {\n      runId\n      role\n      model\n      lifecycleState\n      startedAt\n      endedAt\n      errorSummary\n    }\n    runs {\n      runId\n      role\n      model\n      lifecycleState\n      startedAt\n      endedAt\n    }\n  }\n}"
  },
  {
    "name": "GetTaskType",
    "source": "query GetTaskType($id: ID!) {\n  taskType(id: $id) {\n    id\n    projectId\n    name\n    icon\n    color\n    isDefault\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetTrashSettings",
    "source": "query GetTrashSettings {\n  trashSettings {\n    retentionDays\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetTriageRules",
    "source": "query GetTriageRules {\n  triageRules {\n    id\n    name\n    description\n    enabled\n    order\n    version\n    conditions { origins priorities tags keywords projectId }\n    actions { assigneeId addTags priority projectId expertId }\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "GetUsageBreakdown",
    "source": "query GetUsageBreakdown($filter: UsageFilterInput, $dimension: UsageDimension!) {\n  usageBreakdown(filter: $filter, dimension: $dimension) {\n    key\n    label\n    bucket {\n      calls\n      successCalls\n      failedCalls\n      cancelledCalls\n      durationMs\n      inputTokens\n      outputTokens\n      cacheReadTokens\n      cacheWriteTokens\n      reasoningTokens\n      totalTokens\n      pricedCalls\n      unpricedCalls\n      noUsageCalls\n      estimatedCostUsd\n    }\n  }\n}"
  },
  {
    "name": "GetUsageMeta",
    "source": "query GetUsageMeta {\n  usageMeta {\n    pricingVersion\n    pricingConfigured\n    currency\n    retentionDays\n    maxRecords\n  }\n}"
  },
  {
    "name": "GetUsageSeries",
    "source": "query GetUsageSeries($filter: UsageFilterInput) {\n  usageSeries(filter: $filter) {\n    points {\n      date\n      bucket {\n        calls\n        successCalls\n        failedCalls\n        cancelledCalls\n        durationMs\n        inputTokens\n        outputTokens\n        cacheReadTokens\n        cacheWriteTokens\n        reasoningTokens\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n  }\n}"
  },
  {
    "name": "GetUsageSummary",
    "source": "query GetUsageSummary($filter: UsageFilterInput) {\n  usageSummary(filter: $filter) {\n    totals {\n      calls\n      successCalls\n      failedCalls\n      cancelledCalls\n      durationMs\n      inputTokens\n      outputTokens\n      cacheReadTokens\n      cacheWriteTokens\n      reasoningTokens\n      totalTokens\n      pricedCalls\n      unpricedCalls\n      noUsageCalls\n      estimatedCostUsd\n    }\n    byProject {\n      key\n      label\n      bucket {\n        calls\n        durationMs\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n    byTask {\n      key\n      label\n      bucket {\n        calls\n        durationMs\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n    byRole {\n      key\n      label\n      bucket {\n        calls\n        durationMs\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n    byModel {\n      key\n      label\n      bucket {\n        calls\n        durationMs\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n    byProvider {\n      key\n      label\n      bucket {\n        calls\n        durationMs\n        totalTokens\n        pricedCalls\n        unpricedCalls\n        noUsageCalls\n        estimatedCostUsd\n      }\n    }\n  }\n}"
  },
  {
    "name": "GetWebhookEndpoint",
    "source": "query GetWebhookEndpoint($id: ID!) {\n  webhookEndpoint(id: $id) {\n      id\n      workspaceId\n      name\n      url\n      events\n      projectIds\n      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }\n      enabled\n      createdAt\n      updatedAt\n      createdBy\n      version\n  }\n}"
  },
  {
    "name": "Goals",
    "source": "query Goals($projectId: ID) {\n  goals(projectId: $projectId) {\n    id title description status priority ownerId periodStart periodEnd parentId\n    projectIds milestoneIds initiativeIds progress createdAt updatedAt version\n    keyResults { id title current target unit percent }\n  }\n}"
  },
  {
    "name": "ImportProjectConfig",
    "source": "mutation ImportProjectConfig(\n  $projectId: ID!\n  $payload: String!\n  $dryRun: Boolean\n  $conflictPolicy: ConfigConflictPolicy\n) {\n  importProjectConfig(\n    projectId: $projectId\n    payload: $payload\n    dryRun: $dryRun\n    conflictPolicy: $conflictPolicy\n  ) {\n    projectId\n    valid\n    applied\n    dryRun\n    conflictPolicy\n    created\n    updated\n    skipped\n    warnings\n    errors\n    changes {\n      resource\n      key\n      action\n      reason\n    }\n  }\n}"
  },
  {
    "name": "ImportRecordsCsv",
    "source": "mutation ImportRecordsCsv($tableId: ID!, $csv: String!) {\n  importRecordsCsv(tableId: $tableId, csv: $csv) { imported errors }\n}"
  },
  {
    "name": "Inbox",
    "source": "query Inbox($filter: InboxFilterInput) {\n  inbox(filter: $filter) {\n    id\n    kind\n    priority\n    title\n    summary\n    taskId\n    activityId\n    runId\n    projectId\n    actorKind\n    actorName\n    createdAt\n    readAt\n    snoozedUntil\n  }\n}"
  },
  {
    "name": "InboxUnreadCount",
    "source": "query InboxUnreadCount {\n  inboxUnreadCount\n}"
  },
  {
    "name": "Initiatives",
    "source": "query Initiatives {\n  initiatives { id title description status priority ownerId targetDate projectIds parentId version createdAt updatedAt createdBy projects { id name } }\n}"
  },
  {
    "name": "ListAgentRuns",
    "source": "query ListAgentRuns($filter: AgentRunFilterInput, $limit: Int, $offset: Int) {\n  agentRunList(filter: $filter, limit: $limit, offset: $offset) {\n    total\n    limit\n    offset\n    records {\n      runId\n      taskId\n      projectId\n      workspaceId\n      role\n      actorName\n      model\n      status\n      lifecycleState\n      transitions {\n        from\n        to\n        at\n        reason\n        actor\n        detail\n      }\n      startedAt\n      endedAt\n      durationMs\n      inputTokens\n      outputTokens\n      totalTokens\n      traceId\n      spanId\n      changedFiles\n      error\n      failureCategory\n      errorSummary\n      memoId\n      submissionId\n      reviewId\n      previousRunId\n      retriedBy\n      retryable\n      orphanedAt\n    }\n  }\n}"
  },
  {
    "name": "ListAttachments",
    "source": "query ListAttachments($projectId: ID, $kind: AttachmentKind) {\n  attachments(projectId: $projectId, kind: $kind) {\n    id\n    projectId\n    filename\n    mimeType\n    size\n    kind\n    title\n    summary\n    url\n    downloadUrl\n    researchUri\n    markdown\n    createdAt\n    uploadedBy\n  }\n}"
  },
  {
    "name": "ListAutomationRuns",
    "source": "query ListAutomationRuns($automationId: ID!) {\n  automationRuns(automationId: $automationId) {\n    runId\n    taskId\n    projectId\n    role\n    status\n    lifecycleState\n    automationId\n    startedAt\n    endedAt\n  }\n}"
  },
  {
    "name": "ListAutomations",
    "source": "query ListAutomations {\n  automations {\n    id\n    name\n    description\n    projectId\n    enabled\n    role\n    expertId\n    instructions\n    aiStep { action outputTarget fieldId }\n    version\n    createdBy\n    createdAt\n    updatedAt\n    lastRunAt\n    lastRunId\n    lastScheduledFor\n    trigger { type cron timezone event filters { projectId fromStatus toStatus priority tag } }\n    capabilities { allowedTools approvalPolicy allowedModels }\n  }\n}"
  },
  {
    "name": "ListDecisionEvidence",
    "source": "query ListDecisionEvidence($taskId: ID!) {\n  taskDecisionEvidence(taskId: $taskId) {\n      id\n      workspaceId\n      taskId\n      runId\n      role\n      actorName\n      modelId\n      seqStart\n      seqEnd\n      kind\n      title\n      claim\n      alternatives { option rejectedReason }\n      evidence { kind ref label excerpt contentHash semanticLinkConfirmedBy strength verifiedBy observedAt }\n      uncertainty { source level remediable action note }\n      impact { reversibility blastRadius touches }\n      verification { question method status checkedBy checkedAt }\n      provenance { assertedBy generator modelId promptVersion }\n      crossRoleConfirmations { role runId verdict note }\n      surfaced\n      surfacedReason\n      humanVerdict\n      humanNote\n      version\n      createdAt\n      updatedAt\n  }\n}"
  },
  {
    "name": "ListDocumentVersions",
    "source": "query ListDocumentVersions($documentId: ID!) {\n  documentVersions(documentId: $documentId) {\n    documentId\n    version\n    title\n    body\n    updatedBy\n    updatedAt\n  }\n}"
  },
  {
    "name": "ListDocuments",
    "source": "query ListDocuments($projectId: ID, $scope: DocumentScope) {\n  documents(projectId: $projectId, scope: $scope) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "ListExpertTemplates",
    "source": "query ListExpertTemplates {\n  expertTemplates {\n    id\n    name\n    description\n    category\n    icon\n    baseRole\n    job\n    tools\n    model\n    approvalPolicy\n    skills\n    permissions {\n      editRoles\n      useRoles\n    }\n    tags\n  }\n}"
  },
  {
    "name": "ListExperts",
    "source": "query ListExperts {\n  experts {\n    id\n    name\n    avatar\n    description\n    job\n    baseRole\n    model\n    effort\n    tools\n    approvalPolicy\n    skills\n    skillIds\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n    defaultProjectId\n    defaultWorkdir\n    permissions {\n      editRoles\n      useRoles\n    }\n    canCallExpertIds\n    enabled\n    templateId\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n    canUse\n  }\n}"
  },
  {
    "name": "ListIntakeForms",
    "source": "query ListIntakeForms($projectId: ID) {\n  intakeForms(projectId: $projectId) {\n    id\n    workspaceId\n    projectId\n    token\n    title\n    description\n    fields {\n      key\n      label\n      type\n      required\n      placeholder\n      options\n      maxLength\n    }\n    enabled\n    turnstileRequired\n    createdAt\n    createdBy\n    updatedAt\n    version\n    submitCount\n    lastSubmittedAt\n  }\n}"
  },
  {
    "name": "ListMcpConnectors",
    "source": "query ListMcpConnectors {\n  mcpConnectors {\n    id\n    name\n    url\n    description\n    enabled\n    allowedTools\n    readOnly\n    approvalPolicy\n    allowedRoles\n    credentialPolicy\n    credentialEnvVar\n    createdAt\n    updatedAt\n    version\n    createdBy\n  }\n}"
  },
  {
    "name": "ListMemories",
    "source": "query ListMemories($filter: MemoryFilterInput) {\n  memories(filter: $filter) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    provenance {\n      sourceType\n      sourceActor {\n        kind\n        name\n        modelId\n      }\n      sourceTaskId\n      sourceRunId\n      sourceActivityId\n      sourceUri\n    }\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n  }\n}"
  },
  {
    "name": "ListMergeRecords",
    "source": "query ListMergeRecords($projectId: ID!) {\n  mergeRecords(projectId: $projectId) {\n    id\n    sourceBranchId\n    targetProjectId\n    baseRevisionId\n    targetRevisionId\n    mergedRevisionId\n    proposalId\n    appliedChanges\n    approvedBy\n    mergedBy\n    mergedAt\n    previousMergeId\n  }\n}"
  },
  {
    "name": "ListMergeRequests",
    "source": "query ListMergeRequests($projectId: ID!) {\n  mergeRequests(projectId: $projectId) {\n    id\n    sourceBranchId\n    targetProjectId\n    title\n    description\n    baseRevisionId\n    targetRevisionId\n    status\n    createdBy\n    reviewers\n    approvals { actorId at comment }\n    diff {\n      addedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n      modifiedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }\n      removedTasks\n      conflicts {\n        taskId\n        originTaskId\n        title\n        field\n        baseValue\n        mainValue\n        branchValue\n        resolved\n        resolution\n        resolutionValue\n      }\n    }\n    mergedBy\n    mergedAt\n    rejectedBy\n    rejectedAt\n    rejectReason\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "ListProjectBranches",
    "source": "query ListProjectBranches($projectId: ID!) {\n  projectBranches(projectId: $projectId) {\n    id\n    name\n    kind\n    parentProjectId\n    uri\n    branch {\n      name\n      slug\n      status\n      purpose\n      proposalId\n      baseRevisionId\n      baseRevisionHash\n      reopenedCount\n      previousMergeId\n      lastRollbackId\n    }\n  }\n}"
  },
  {
    "name": "ListProjectRevisions",
    "source": "query ListProjectRevisions($projectId: ID!) {\n  projectRevisions(projectId: $projectId) {\n    id\n    projectId\n    parentRevisionId\n    source\n    summary\n    hash\n    createdBy\n    createdAt\n  }\n}"
  },
  {
    "name": "ListProjectTemplates",
    "source": "query ListProjectTemplates {\n  projectTemplates {\n    id\n    name\n    category\n    icon\n    description\n    highlights\n    estimateSystem\n    starterTaskCount\n    savedViewCount\n    skillCount\n    workflowSummary\n  }\n}"
  },
  {
    "name": "ListProjectUpdates",
    "source": "query ListProjectUpdates($projectId: ID!) {\n  projectUpdates(projectId: $projectId) {\n    id\n    projectId\n    health\n    body\n    authorId\n    authorName\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "ListProposals",
    "source": "query ListProposals($projectId: ID) {\n  proposals(projectId: $projectId) {\n    id\n    projectId\n    title\n    goal\n    status\n    parentId\n    createdAt\n    updatedAt\n    version\n    uri\n  }\n}"
  },
  {
    "name": "ListReferences",
    "source": "query ListReferences($projectId: ID) {\n  referenceEntries(projectId: $projectId) {\n    id\n    projectId\n    content\n    url\n    category\n    tags\n    note\n    status\n    snapshot {\n      status\n      title\n      finalUrl\n      fetchedAt\n      bytes\n      hash\n      error\n      contentUrl\n    }\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "ListResearchReports",
    "source": "query ListResearchReports {\n  researchReports {\n    id\n    title\n    summary\n    file\n    createdAt\n    uri\n    bodyUrl\n  }\n}"
  },
  {
    "name": "ListRetroEntries",
    "source": "query ListRetroEntries($projectId: ID) {\n  retroEntries(projectId: $projectId) {\n    id\n    projectId\n    title\n    phase\n    kind\n    background\n    cause\n    conclusion\n    links\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "ListReviewQueue",
    "source": "query ListReviewQueue($filter: ReviewQueueFilterInput) {\n  reviewQueue(filter: $filter) {\n    state\n    activeRunId\n    reviewCount\n    lastReviewAt\n    lastReviewer { kind name modelId }\n    task { id title status priority reviewStatus projectId updatedAt }\n    latestSubmission { id hash machine note prUrl commitUrl branch createdAt }\n    codeLinks { submissionId prUrl commitUrl branch createdAt }\n  }\n}"
  },
  {
    "name": "ListRollbackRecords",
    "source": "query ListRollbackRecords($projectId: ID!) {\n  rollbackRecords(projectId: $projectId) {\n    id\n    targetProjectId\n    targetMergeId\n    targetRevisionId\n    mode\n    inverseChanges\n    conflicts\n    forced\n    reason\n    requestedBy\n    approvedBy\n    appliedBy\n    appliedAt\n    resultRevisionId\n  }\n}"
  },
  {
    "name": "ListRunDecisionEvidence",
    "source": "query ListRunDecisionEvidence($runId: ID!) {\n  runDecisionEvidence(runId: $runId) {\n      id\n      workspaceId\n      taskId\n      runId\n      role\n      actorName\n      modelId\n      seqStart\n      seqEnd\n      kind\n      title\n      claim\n      alternatives { option rejectedReason }\n      evidence { kind ref label excerpt contentHash semanticLinkConfirmedBy strength verifiedBy observedAt }\n      uncertainty { source level remediable action note }\n      impact { reversibility blastRadius touches }\n      verification { question method status checkedBy checkedAt }\n      provenance { assertedBy generator modelId promptVersion }\n      crossRoleConfirmations { role runId verdict note }\n      surfaced\n      surfacedReason\n      humanVerdict\n      humanNote\n      version\n      createdAt\n      updatedAt\n  }\n}"
  },
  {
    "name": "ListSavedViews",
    "source": "query ListSavedViews($projectId: ID) {\n  savedViews(projectId: $projectId) {\n    id\n    scope\n    projectId\n    name\n    description\n    filters {\n      statuses\n      priorities\n      buckets\n      assigneeId\n      projectId\n      proposalId\n      milestoneId\n      cycleId\n      moduleId\n      tag\n      visibility\n      due\n      blocked\n      query\n    }\n    groupBy\n    sortBy\n    sortDirection\n    layout\n    visibleFields\n    isShared\n    pinned\n    ownerId\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "ListShareLinks",
    "source": "query ListShareLinks($resourceKind: ShareLinkResourceKind, $resourceId: ID) {\n  shareLinks(resourceKind: $resourceKind, resourceId: $resourceId) {\n    id\n    workspaceId\n    resourceKind\n    resourceId\n    token\n    expiresAt\n    revokedAt\n    createdAt\n    createdBy\n    lastViewedAt\n    viewCount\n    active\n  }\n}"
  },
  {
    "name": "ListSkills",
    "source": "query ListSkills($projectId: ID) {\n  skills(projectId: $projectId) {\n    id\n    workspaceId\n    projectId\n    name\n    description\n    instructions\n    enabled\n    version\n    createdBy\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "ListTaskComments",
    "source": "query ListTaskComments($taskId: ID!, $limit: Int, $cursor: String) {\n  taskComments(taskId: $taskId, limit: $limit, cursor: $cursor) {\n    comments {\n      id\n      taskId\n      parentCommentId\n      authorId\n      authorKind\n      authorName\n      body\n      mentions\n      version\n      createdAt\n      updatedAt\n      deletedAt\n    }\n    totalCount\n    nextCursor\n  }\n}"
  },
  {
    "name": "ListTasks",
    "source": "query ListTasks($status: TaskStatus, $bucket: TaskBucket, $view: String) {\n  tasks(status: $status, bucket: $bucket, view: $view) {\n    id\n    title\n    notes\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    cycleId\n    moduleIds\n    typeId\n    customFields\n    estimate\n    trackedMinutes\n    reviewStatus\n    reviewedBy {\n      kind\n      name\n      modelId\n    }\n    reviewedAt\n    reviewCommit\n    dueDate\n    tags\n    pinned\n    createdAt\n    completedAt\n    assigneeId\n    reporterId\n    version\n    updatedAt\n    claimedBy\n    claimedAt\n    blockedBy\n    blockers\n    engagement {\n      humanClicks\n      humanReads\n      agentClicks\n      agentReads\n    }\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "ListTrash",
    "source": "query ListTrash {\n  trashTasks {\n    id\n    title\n    notes\n    status\n    priority\n    bucket\n    projectId\n    tags\n    deletedAt\n    expiresAt\n    retentionDays\n    deletedBy { kind name modelId }\n  }\n}"
  },
  {
    "name": "ListTriageQueue",
    "source": "query ListTriageQueue($projectId: ID) {\n  triageQueue(projectId: $projectId) {\n    id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "ListUsageCalls",
    "source": "query ListUsageCalls($filter: UsageFilterInput, $limit: Int, $offset: Int) {\n  usageCalls(filter: $filter, limit: $limit, offset: $offset) {\n    total\n    limit\n    offset\n    records {\n      id\n      workspaceId\n      projectId\n      taskId\n      runId\n      role\n      actorName\n      provider\n      model\n      status\n      startedAt\n      finishedAt\n      durationMs\n      inputTokens\n      outputTokens\n      cacheReadTokens\n      cacheWriteTokens\n      reasoningTokens\n      totalTokens\n      usageSource\n      pricingStatus\n      estimatedCostUsd\n      currency\n      pricingVersion\n      errorSummary\n      createdAt\n    }\n  }\n}"
  },
  {
    "name": "ListWebhookDeliveries",
    "source": "query ListWebhookDeliveries($endpointId: ID, $limit: Int, $cursor: String) {\n  webhookDeliveries(endpointId: $endpointId, limit: $limit, cursor: $cursor) {\n    deliveries {\n      id\n      endpointId\n      eventId\n      event\n      status\n      attempts\n      lastStatusCode\n      lastError\n      nextAttemptAt\n      createdAt\n      completedAt\n    }\n    totalCount\n    nextCursor\n  }\n}"
  },
  {
    "name": "ListWebhookEndpoints",
    "source": "query ListWebhookEndpoints {\n  webhookEndpoints {\n      id\n      workspaceId\n      name\n      url\n      events\n      projectIds\n      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }\n      enabled\n      createdAt\n      updatedAt\n      createdBy\n      version\n  }\n}"
  },
  {
    "name": "ListWorklogs",
    "source": "query ListWorklogs($filter: WorklogFilterInput) {\n  worklogs(filter: $filter) {\n    id\n    workspaceId\n    taskId\n    userId\n    startedAt\n    endedAt\n    durationMinutes\n    note\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "ListWorkspaceOrg",
    "source": "query ListWorkspaceOrg {\n  workspaceOrg {\n    workspaceId\n    name\n    areas {\n      id\n      name\n      createdAt\n    }\n    projects {\n      id\n      name\n      areaId\n      description\n      overview\n      estimateSystem\n      createdAt\n    }\n  }\n}"
  },
  {
    "name": "MarkAllNotificationsRead",
    "source": "mutation MarkAllNotificationsRead {\n  markAllNotificationsRead\n}"
  },
  {
    "name": "MarkNotificationRead",
    "source": "mutation MarkNotificationRead($id: ID!, $read: Boolean) {\n  markNotificationRead(id: $id, read: $read) {\n    id\n    readAt\n  }\n}"
  },
  {
    "name": "MarkTriageDuplicate",
    "source": "mutation MarkTriageDuplicate($id: ID!, $primaryTaskId: ID!) {\n  markTriageDuplicate(id: $id, primaryTaskId: $primaryTaskId) {\n    id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    trackedMinutes\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "MeetingCaptures",
    "source": "query MeetingCaptures($projectId: ID) {\n  meetingCaptures(projectId: $projectId) {\n    id projectId title transcript createdBy createdAt updatedAt version createdTaskIds acceptedSuggestionIds\n    suggestions { id title notes priority assigneeHint sourceLine }\n  }\n}"
  },
  {
    "name": "MergeBranchProjectConfig",
    "source": "mutation MergeBranchProjectConfig($sourceBranchId: ID!, $dryRun: Boolean, $conflictPolicy: ConfigConflictPolicy) {\n  mergeBranchProjectConfig(sourceBranchId: $sourceBranchId, dryRun: $dryRun, conflictPolicy: $conflictPolicy) {\n    projectId\n    valid\n    applied\n    dryRun\n    conflictPolicy\n    changes { resource key action reason }\n    warnings\n    errors\n    created\n    updated\n    skipped\n  }\n}"
  },
  {
    "name": "MergeDuplicateTasks",
    "source": "mutation MergeDuplicateTasks($duplicateTaskId: ID!, $primaryTaskId: ID!) {\n  mergeDuplicateTasks(duplicateTaskId: $duplicateTaskId, primaryTaskId: $primaryTaskId) {\n    movedActivity\n    duplicate { id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    updatedAt\n    version }\n    primary { id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    updatedAt\n    version }\n    relation { id\n    taskId\n    relatedTaskId\n    type\n    direction\n    createdBy\n    createdAt }\n  }\n}"
  },
  {
    "name": "MergeProjectBranch",
    "source": "mutation MergeProjectBranch($id: ID!, $expectedVersion: Int) {\n  mergeProjectBranch(id: $id, expectedVersion: $expectedVersion) {\n    mergeRequest { id status mergedBy mergedAt version }\n    mergeRecord {\n      id\n      sourceBranchId\n      targetProjectId\n      mergedRevisionId\n      proposalId\n      appliedChanges\n      approvedBy\n      mergedBy\n      mergedAt\n    }\n    revision { id projectId source summary hash createdAt }\n  }\n}"
  },
  {
    "name": "Portfolio",
    "source": "query Portfolio($initiativeId: ID, $projectIds: [ID!]) {\n  portfolio(initiativeId: $initiativeId, projectIds: $projectIds) {\n    generatedAt\n    initiativeId\n    projectCount\n    totalTasks\n    doneTasks\n    overdueTasks\n    totalTrackedMinutes\n    totalEstimateMinutes\n    projects {\n      projectId\n      name\n      areaId\n      areaName\n      kind\n      parentProjectId\n      health\n      progressPercent\n      totalTasks\n      doneTasks\n      activeTasks\n      overdueTasks\n      highPriorityTasks\n      milestoneCount\n      milestonesDone\n      trackedMinutes\n      estimateMinutes\n      loadMinutes\n      latestUpdateAt\n      latestUpdateBody\n    }\n  }\n}"
  },
  {
    "name": "PortfolioTimeline",
    "source": "query PortfolioTimeline($projectIds: [ID!]) {\n  portfolioTimeline(projectIds: $projectIds) {\n    generatedAt startDate endDate today\n    bars { taskId title status priority projectId assigneeId startDate endDate dueDate milestoneId isOverdue dependencies blockedByOpen }\n    edges { fromTaskId toTaskId crossProject }\n    milestones { id title targetDate projectId progressPercent }\n  }\n}"
  },
  {
    "name": "ProbeMcpConnector",
    "source": "query ProbeMcpConnector($id: ID!) {\n  probeMcpConnector(id: $id) {\n    allowed\n    denied { name reason }\n    tools { name description inputSchema readOnlyHint }\n  }\n}"
  },
  {
    "name": "ProjectBranchAlignment",
    "source": "query ProjectBranchAlignment($projectId: ID!) {\n  projectBranchAlignment(projectId: $projectId) {\n    isGitRepo repoRoot projectId targetBranch currentBranch dirty branchExists defaultBranch\n    worktrees { path branch }\n    action worktreePath commands reason error\n  }\n}"
  },
  {
    "name": "ProjectCustomFields",
    "source": "query ProjectCustomFields($projectId: ID!) {\n  projectCustomFields(projectId: $projectId) {\n    id\n    projectId\n    name\n    type\n    options\n    required\n    defaultValue\n    appliesToTypeIds\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "ProjectCycles",
    "source": "query ProjectCycles($projectId: ID!) {\n  projectCycles(projectId: $projectId) {\n    id\n    projectId\n    title\n    description\n    startDate\n    endDate\n    status\n    leadId\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "ProjectMembers",
    "source": "query ProjectMembers($projectId: ID!) {\n  projectMembers(projectId: $projectId) {\n    projectId\n    userId\n    role\n    createdAt\n    createdBy\n    updatedAt\n  }\n}"
  },
  {
    "name": "ProjectMilestones",
    "source": "query ProjectMilestones($projectId: ID!) {\n  projectMilestones(projectId: $projectId) {\n    id\n    projectId\n    title\n    description\n    targetDate\n    order\n    createdAt\n    updatedAt\n    version\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "ProjectModules",
    "source": "query ProjectModules($projectId: ID!) {\n  projectModules(projectId: $projectId) {\n    id\n    projectId\n    title\n    description\n    leadId\n    memberIds\n    status\n    startDate\n    targetDate\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "ProjectTaskTypes",
    "source": "query ProjectTaskTypes($projectId: ID!) {\n  projectTaskTypes(projectId: $projectId) {\n    id\n    projectId\n    name\n    icon\n    color\n    isDefault\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "ProjectTimeline",
    "source": "query ProjectTimeline($projectId: ID!) {\n  projectTimeline(projectId: $projectId) {\n    generatedAt startDate endDate today\n    bars { taskId title status priority projectId assigneeId startDate endDate dueDate milestoneId isOverdue dependencies blockedByOpen }\n    edges { fromTaskId toTaskId crossProject }\n    milestones { id title targetDate projectId progressPercent }\n  }\n}"
  },
  {
    "name": "PurgeTrashTask",
    "source": "mutation PurgeTrashTask($id: ID!) {\n  purgeTrashTask(id: $id)\n}"
  },
  {
    "name": "RagSearch",
    "source": "query RagSearch($query: String!, $mode: String, $limit: Int) {\n  ragSearch(query: $query, mode: $mode, limit: $limit) {\n    query\n    answer\n    mode\n    usedLightRag\n    fallbackReason\n    responseTimeMs\n    citations {\n      referenceId\n      uri\n      kind\n      id\n      title\n      snippet\n      projectId\n    }\n  }\n}"
  },
  {
    "name": "RagStatus",
    "source": "query RagStatus {\n  ragStatus {\n    enabled\n    available\n    reason\n    baseUrl\n    lastSyncAt\n    total\n    indexed\n    pending\n    failed\n    entries {\n      sourceUri\n      kind\n      sourceId\n      projectId\n      title\n      fileSource\n      status\n      error\n      lightragDocId\n      trackId\n      indexedAt\n      updatedAt\n    }\n  }\n}"
  },
  {
    "name": "RagSync",
    "source": "mutation RagSync($force: Boolean) {\n  ragSync(force: $force) {\n    total\n    indexed\n    queued\n    failed\n    removed\n    unchanged\n    lastSyncAt\n  }\n}"
  },
  {
    "name": "ReadMemoBody",
    "source": "query ReadMemoBody($id: ID!) {\n  memoBody(id: $id)\n}"
  },
  {
    "name": "ReadReviewBody",
    "source": "query ReadReviewBody($id: ID!) {\n  reviewBody(id: $id)\n}"
  },
  {
    "name": "RebaseProjectBranch",
    "source": "mutation RebaseProjectBranch($id: ID!) {\n  rebaseProjectBranch(id: $id) {\n    branch { id parentProjectId branch { baseRevisionId baseRevisionHash updatedAt } }\n    revision { id projectId parentRevisionId source summary hash createdAt }\n    appliedTasks\n    appliedFields\n  }\n}"
  },
  {
    "name": "RecordTables",
    "source": "query RecordTables { recordTables { id name description fields { id name type options required } createdAt updatedAt version } }"
  },
  {
    "name": "Records",
    "source": "query Records($tableId: ID!) { records(tableId: $tableId) { id tableId values createdAt updatedAt version } }"
  },
  {
    "name": "RedeliverWebhookDelivery",
    "source": "mutation RedeliverWebhookDelivery($id: ID!) {\n  redeliverWebhookDelivery(id: $id) {\n    id\n    endpointId\n    eventId\n    event\n    status\n    attempts\n    lastStatusCode\n    lastError\n    nextAttemptAt\n    createdAt\n    completedAt\n  }\n}"
  },
  {
    "name": "RefreshMergeRequest",
    "source": "mutation RefreshMergeRequest($id: ID!, $expectedVersion: Int) {\n  refreshMergeRequest(id: $id, expectedVersion: $expectedVersion) {\n    id\n    status\n    version\n    diff {\n      addedTasks { taskId title }\n      modifiedTasks { taskId title fields { field } }\n      conflicts { taskId field resolved }\n    }\n  }\n}"
  },
  {
    "name": "RejectMergeRequest",
    "source": "mutation RejectMergeRequest($id: ID!, $reason: String, $expectedVersion: Int) {\n  rejectMergeRequest(id: $id, reason: $reason, expectedVersion: $expectedVersion) {\n    id\n    status\n    rejectReason\n    version\n  }\n}"
  },
  {
    "name": "ReleaseTask",
    "source": "mutation ReleaseTask($id: ID!) {\n  releaseTask(id: $id) {\n    id\n    title\n    claimedBy\n    claimedAt\n    version\n    updatedAt\n  }\n}"
  },
  {
    "name": "RememberMemory",
    "source": "mutation RememberMemory($input: RememberMemoryInput!) {\n  rememberMemory(input: $input) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    provenance {\n      sourceType\n      sourceActor {\n        kind\n        name\n        modelId\n      }\n      sourceTaskId\n      sourceRunId\n      sourceActivityId\n      sourceUri\n    }\n    createdBy\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "RemoveProjectMember",
    "source": "mutation RemoveProjectMember($projectId: ID!, $userId: ID!) {\n  removeProjectMember(projectId: $projectId, userId: $userId)\n}"
  },
  {
    "name": "ReopenProjectBranch",
    "source": "mutation ReopenProjectBranch($id: ID!) {\n  reopenProjectBranch(id: $id) {\n    id\n    name\n    kind\n    parentProjectId\n    branch { status reopenedCount previousMergeId updatedAt }\n  }\n}"
  },
  {
    "name": "RequestAgentInput",
    "source": "mutation RequestAgentInput($runId: ID!, $prompt: String!) {\n  requestAgentInput(runId: $runId, prompt: $prompt) {\n    runId\n    taskId\n    role\n    lifecycleState\n    status\n    startedAt\n  }\n}"
  },
  {
    "name": "RescheduleTimelineTask",
    "source": "mutation RescheduleTimelineTask($taskId: ID!, $dueDate: String, $expectedVersion: Int) {\n  rescheduleTimelineTask(taskId: $taskId, dueDate: $dueDate, expectedVersion: $expectedVersion) {\n    id title dueDate status version updatedAt\n  }\n}"
  },
  {
    "name": "ResolveEntity",
    "source": "query ResolveEntity($uri: String!) {\n  resolveEntity(uri: $uri) {\n    uri\n    kind\n    id\n    title\n    summary\n    exists\n    dangling\n    webPath\n    projectBranch { projectId mainProjectId branchId name slug status gitBranch }\n  }\n}"
  },
  {
    "name": "ResolveMergeConflict",
    "source": "mutation ResolveMergeConflict($input: ResolveMergeConflictInput!, $expectedVersion: Int) {\n  resolveMergeConflict(input: $input, expectedVersion: $expectedVersion) {\n    id\n    status\n    version\n    diff {\n      conflicts { taskId field resolved resolution resolutionValue }\n    }\n  }\n}"
  },
  {
    "name": "RestoreDocumentVersion",
    "source": "mutation RestoreDocumentVersion($documentId: ID!, $version: Int!, $expectedVersion: Int) {\n  restoreDocumentVersion(documentId: $documentId, version: $version, expectedVersion: $expectedVersion) {\n    id\n    scope\n    projectId\n    title\n    body\n    tags\n    version\n    updatedAt\n  }\n}"
  },
  {
    "name": "RestoreProjectSnapshot",
    "source": "mutation RestoreProjectSnapshot($projectId: ID!, $revisionId: ID!) {\n  restoreProjectSnapshot(projectId: $projectId, revisionId: $revisionId) {\n    id\n    projectId\n    parentRevisionId\n    source\n    summary\n    hash\n    createdBy\n    createdAt\n  }\n}"
  },
  {
    "name": "RestoreTask",
    "source": "mutation RestoreTask($id: ID!) {\n  restoreTask(id: $id) {\n    id\n    title\n    notes\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    dueDate\n    tags\n    pinned\n    version\n    updatedAt\n  }\n}"
  },
  {
    "name": "RetryAgentRun",
    "source": "mutation RetryAgentRun($runId: ID!, $extraInstructions: String) {\n  retryAgentRun(runId: $runId, extraInstructions: $extraInstructions) {\n    runId\n    taskId\n    role\n    model\n    text\n    durationMs\n    inputTokens\n    outputTokens\n    changedFiles\n    previousRunId\n  }\n}"
  },
  {
    "name": "RevokeDocumentPublicLink",
    "source": "mutation RevokeDocumentPublicLink($documentId: ID!) {\n  revokeDocumentPublicLink(documentId: $documentId) {\n    id title version publicShareToken publicShareCreatedAt publicShareCreatedBy publicShareViewCount publicShareLastViewedAt\n  }\n}"
  },
  {
    "name": "RevokeShareLink",
    "source": "mutation RevokeShareLink($id: ID!) {\n  revokeShareLink(id: $id) {\n    id\n    workspaceId\n    resourceKind\n    resourceId\n    token\n    expiresAt\n    revokedAt\n    createdAt\n    createdBy\n    lastViewedAt\n    viewCount\n    active\n  }\n}"
  },
  {
    "name": "RollbackProjectMerge",
    "source": "mutation RollbackProjectMerge($id: ID!, $input: RollbackProjectMergeInput!) {\n  rollbackProjectMerge(id: $id, input: $input) {\n    rollbackRecord {\n      id\n      targetMergeId\n      mode\n      inverseChanges\n      conflicts\n      forced\n      reason\n      resultRevisionId\n    }\n    revision { id projectId source summary hash createdAt }\n    branch { id name kind parentProjectId branch { status reopenedCount lastRollbackId } }\n  }\n}"
  },
  {
    "name": "RotateDocumentPublicLink",
    "source": "mutation RotateDocumentPublicLink($documentId: ID!) {\n  rotateDocumentPublicLink(documentId: $documentId) {\n    id title version publicShareToken publicShareCreatedAt publicShareCreatedBy publicShareViewCount publicShareLastViewedAt\n  }\n}"
  },
  {
    "name": "RotateDocumentShareToken",
    "source": "mutation RotateDocumentShareToken($id: ID!) {\n  rotateDocumentShareToken(id: $id) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "RotateIntakeFormToken",
    "source": "mutation RotateIntakeFormToken($id: ID!) {\n  rotateIntakeFormToken(id: $id) {\n    id\n    workspaceId\n    projectId\n    token\n    title\n    description\n    fields {\n      key\n      label\n      type\n      required\n      placeholder\n      options\n      maxLength\n    }\n    enabled\n    turnstileRequired\n    createdAt\n    createdBy\n    updatedAt\n    version\n    submitCount\n    lastSubmittedAt\n  }\n}"
  },
  {
    "name": "RotateShareLinkToken",
    "source": "mutation RotateShareLinkToken($id: ID!) {\n  rotateShareLinkToken(id: $id) {\n    id\n    workspaceId\n    resourceKind\n    resourceId\n    token\n    expiresAt\n    revokedAt\n    createdAt\n    createdBy\n    lastViewedAt\n    viewCount\n    active\n  }\n}"
  },
  {
    "name": "RotateWebhookSecret",
    "source": "mutation RotateWebhookSecret($id: ID!) {\n  rotateWebhookSecret(id: $id) {\n    secret\n    endpoint {\n      id\n      workspaceId\n      name\n      url\n      events\n      projectIds\n      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }\n      enabled\n      createdAt\n      updatedAt\n      createdBy\n      version\n    }\n  }\n}"
  },
  {
    "name": "RuleRuns",
    "source": "query RuleRuns($ruleId: ID, $taskId: ID, $limit: Int) {\n  ruleRuns(ruleId: $ruleId, taskId: $taskId, limit: $limit) { id ruleId ruleName taskId event actionsApplied errors summary createdAt }\n}"
  },
  {
    "name": "RuleTemplates",
    "source": "query RuleTemplates {\n  ruleTemplates {\n    id name description icon\n    trigger { event fromStatus toStatus priority tag }\n    conditions { statuses priorities tags projectId query }\n    actions { type value fieldId fieldValue }\n  }\n}"
  },
  {
    "name": "Rules",
    "source": "query Rules($projectId: ID) {\n  rules(projectId: $projectId) {\n    id name description projectId enabled templateId createdBy createdAt updatedAt version\n    trigger { event fromStatus toStatus priority tag }\n    conditions { statuses priorities tags projectId query }\n    actions { type value fieldId fieldValue }\n  }\n}"
  },
  {
    "name": "RunAgent",
    "source": "mutation RunAgent($input: RunAgentInput!) {\n  runAgent(input: $input) {\n    runId\n    taskId\n    role\n    model\n    text\n    durationMs\n    inputTokens\n    outputTokens\n    changedFiles\n    memo {\n      id\n      title\n      summary\n      actor {\n        kind\n        name\n        modelId\n      }\n      createdAt\n    }\n    submission {\n      id\n      hash\n      machine\n      note\n      actor {\n        kind\n        name\n        modelId\n      }\n      createdAt\n    }\n    review {\n      id\n      taskId\n      rating\n      kind\n      summary\n      actor {\n        kind\n        name\n        modelId\n      }\n      createdAt\n    }\n  }\n}"
  },
  {
    "name": "RunAutomation",
    "source": "mutation RunAutomation($id: ID!) {\n  runAutomation(id: $id) {\n    runId\n    taskId\n    role\n    model\n    durationMs\n    memo { id title }\n    submission { id hash }\n    review { id rating }\n  }\n}"
  },
  {
    "name": "RunDelegatedAgent",
    "source": "mutation RunDelegatedAgent($input: RunDelegatedAgentInput!) {\n  runDelegatedAgent(input: $input) {\n    runId\n    taskId\n    role\n    model\n    text\n    durationMs\n    memo {\n      id\n      title\n    }\n    submission {\n      id\n      hash\n    }\n    review {\n      id\n      rating\n    }\n  }\n}"
  },
  {
    "name": "RunPlanAgent",
    "source": "mutation RunPlanAgent($input: RunPlanAgentInput!) {\n  runPlanAgent(input: $input) {\n    runId\n    taskId\n    role\n    model\n    text\n    durationMs\n    inputTokens\n    outputTokens\n    memo {\n      id\n      title\n      summary\n      actor {\n        kind\n        name\n        modelId\n      }\n      createdAt\n    }\n  }\n}"
  },
  {
    "name": "RunTaskRecurrence",
    "source": "mutation RunTaskRecurrence($id: ID!) {\n  runTaskRecurrence(id: $id) { taskId recurrence { id lastRunAt lastCreatedTaskId nextRunAt version } }\n}"
  },
  {
    "name": "RunTeamPipeline",
    "source": "mutation RunTeamPipeline($input: RunTeamPipelineInput!) {\n  runTeamPipeline(input: $input) {\n    taskId\n    roles\n    runs {\n      runId\n      taskId\n      role\n      model\n      text\n      durationMs\n      changedFiles\n      memo {\n        id\n        title\n        actor {\n          kind\n          name\n          modelId\n        }\n      }\n      submission {\n        id\n        hash\n        actor {\n          kind\n          name\n          modelId\n        }\n      }\n      review {\n        id\n        rating\n        kind\n        actor {\n          kind\n          name\n          modelId\n        }\n      }\n    }\n  }\n}"
  },
  {
    "name": "SearchWorkspace",
    "source": "query SearchWorkspace($query: String!, $limit: Int) {\n  search(query: $query, limit: $limit) {\n    kind\n    id\n    title\n    subtitle\n    uri\n    score\n    projectId\n  }\n}"
  },
  {
    "name": "SetMemoryEnabled",
    "source": "mutation SetMemoryEnabled($id: ID!, $enabled: Boolean!, $expectedVersion: Int) {\n  setMemoryEnabled(id: $id, enabled: $enabled, expectedVersion: $expectedVersion) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "SetProjectMember",
    "source": "mutation SetProjectMember($input: SetProjectMemberInput!) {\n  setProjectMember(input: $input) {\n    projectId\n    userId\n    role\n    createdAt\n    createdBy\n    updatedAt\n  }\n}"
  },
  {
    "name": "SetSkillEnabled",
    "source": "mutation SetSkillEnabled($id: ID!, $enabled: Boolean!, $expectedVersion: Int) {\n  setSkillEnabled(id: $id, enabled: $enabled, expectedVersion: $expectedVersion) {\n    id\n    name\n    enabled\n    version\n  }\n}"
  },
  {
    "name": "SnoozeNotification",
    "source": "mutation SnoozeNotification($id: ID!, $until: String!) {\n  snoozeNotification(id: $id, until: $until) {\n    id\n    snoozedUntil\n  }\n}"
  },
  {
    "name": "SnoozeTriageTask",
    "source": "mutation SnoozeTriageTask($id: ID!, $until: String!) {\n  snoozeTriageTask(id: $id, until: $until) {\n    id\n    title\n    status\n    priority\n    projectId\n    origin\n    triageState\n    triageReason\n    duplicateOf\n    triageSnoozedUntil\n    tags\n    assigneeId\n    trackedMinutes\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "StartTimer",
    "source": "mutation StartTimer($input: StartTimerInput!) {\n  startTimer(input: $input) {\n    id\n    workspaceId\n    userId\n    taskId\n    startedAt\n    note\n  }\n}"
  },
  {
    "name": "StopTimer",
    "source": "mutation StopTimer($input: StopTimerInput) {\n  stopTimer(input: $input) {\n    id\n    workspaceId\n    taskId\n    userId\n    startedAt\n    endedAt\n    durationMinutes\n    note\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "SubmitAgentInput",
    "source": "mutation SubmitAgentInput($runId: ID!, $input: String!) {\n  submitAgentInput(runId: $runId, input: $input) {\n    runId\n    taskId\n    role\n    model\n    text\n    durationMs\n    inputTokens\n    outputTokens\n    changedFiles\n    previousRunId\n  }\n}"
  },
  {
    "name": "SubmitTaskAcceptance",
    "source": "mutation SubmitTaskAcceptance($input: SubmitTaskAcceptanceInput!) {\n  submitTaskAcceptance(input: $input) {\n    id\n    title\n    status\n    version\n    reviewStatus\n    reviewedBy {\n      kind\n      name\n      modelId\n    }\n    reviewedAt\n    reviewCommit\n    updatedAt\n  }\n}"
  },
  {
    "name": "SubmitTaskForReview",
    "source": "mutation SubmitTaskForReview($id: ID!, $expectedVersion: Int) {\n  updateTask(input: { id: $id, expectedVersion: $expectedVersion, status: review }) {\n    id\n    title\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    dueDate\n    tags\n    pinned\n    completedAt\n    assigneeId\n    reporterId\n    version\n    trackedMinutes\n    updatedAt\n    reviewStatus\n    reviewedBy {\n      kind\n      name\n      modelId\n    }\n    reviewedAt\n    reviewCommit\n    claimedBy\n    claimedAt\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "SubscribeTask",
    "source": "mutation SubscribeTask($taskId: ID!) {\n  subscribeTask(taskId: $taskId)\n}"
  },
  {
    "name": "TaskAgentPrompt",
    "source": "query TaskAgentPrompt($taskId: ID!, $maxChars: Int) {\n  taskAgentPrompt(taskId: $taskId, maxChars: $maxChars)\n}"
  },
  {
    "name": "TaskRecurrences",
    "source": "query TaskRecurrences($projectId: ID) {\n  taskRecurrences(projectId: $projectId) {\n    id name cron timezone frequency enabled nextRunAt lastRunAt lastCreatedTaskId createdBy createdAt updatedAt version\n    template { title notes projectId priority tags assigneeId }\n  }\n}"
  },
  {
    "name": "TaskRelations",
    "source": "query TaskRelations($taskId: ID) {\n  taskRelations(taskId: $taskId) {\n    id\n    taskId\n    relatedTaskId\n    type\n    direction\n    createdBy\n    createdAt\n  }\n}"
  },
  {
    "name": "TaskSubscriptions",
    "source": "query TaskSubscriptions {\n  taskSubscriptions\n}"
  },
  {
    "name": "TestWebhookEndpoint",
    "source": "mutation TestWebhookEndpoint($id: ID!) {\n  testWebhookEndpoint(id: $id) {\n    ok\n    statusCode\n    error\n    deliveryId\n    eventId\n    event\n    durationMs\n    testedAt\n  }\n}"
  },
  {
    "name": "UnsubscribeTask",
    "source": "mutation UnsubscribeTask($taskId: ID!) {\n  unsubscribeTask(taskId: $taskId)\n}"
  },
  {
    "name": "UpdateAgentGuidance",
    "source": "mutation UpdateAgentGuidance($input: UpdateAgentGuidanceInput!) {\n  updateAgentGuidance(input: $input) {\n    scope\n    projectId\n    body\n    version\n    updatedBy\n    updatedAt\n    history { version body updatedBy updatedAt }\n  }\n}"
  },
  {
    "name": "UpdateAgentTokenBudget",
    "source": "mutation UpdateAgentTokenBudget($id: ID!, $monthlyTokenBudget: Int, $monthlyCostBudgetUsd: Float) {\n  updateAgentTokenBudget(id: $id, monthlyTokenBudget: $monthlyTokenBudget, monthlyCostBudgetUsd: $monthlyCostBudgetUsd) {\n    id\n    name\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n  }\n}"
  },
  {
    "name": "UpdateAutomation",
    "source": "mutation UpdateAutomation($input: UpdateAutomationInput!) {\n  updateAutomation(input: $input) {\n    id\n    name\n    description\n    projectId\n    enabled\n    role\n    expertId\n    instructions\n    aiStep { action outputTarget fieldId }\n    version\n    createdBy\n    createdAt\n    updatedAt\n    lastRunAt\n    lastRunId\n    lastScheduledFor\n    trigger { type cron timezone event filters { projectId fromStatus toStatus priority tag } }\n    capabilities { allowedTools approvalPolicy allowedModels }\n  }\n}"
  },
  {
    "name": "UpdateCycle",
    "source": "mutation UpdateCycle($input: UpdateCycleInput!) {\n  updateCycle(input: $input) {\n    id\n    projectId\n    title\n    description\n    startDate\n    endDate\n    status\n    leadId\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateDashboard",
    "source": "mutation UpdateDashboard($input: UpdateDashboardInput!) {\n  updateDashboard(input: $input) {\n    id name description projectId createdBy createdAt updatedAt version\n    widgets { id title type metric groupBy projectId }\n  }\n}"
  },
  {
    "name": "UpdateDecisionEvidence",
    "source": "mutation UpdateDecisionEvidence($input: UpdateDecisionEvidenceInput!) {\n  updateDecisionEvidence(input: $input) {\n      id\n      workspaceId\n      taskId\n      runId\n      role\n      actorName\n      modelId\n      seqStart\n      seqEnd\n      kind\n      title\n      claim\n      alternatives { option rejectedReason }\n      evidence { kind ref label excerpt contentHash semanticLinkConfirmedBy strength verifiedBy observedAt }\n      uncertainty { source level remediable action note }\n      impact { reversibility blastRadius touches }\n      verification { question method status checkedBy checkedAt }\n      provenance { assertedBy generator modelId promptVersion }\n      crossRoleConfirmations { role runId verdict note }\n      surfaced\n      surfacedReason\n      humanVerdict\n      humanNote\n      version\n      createdAt\n      updatedAt\n  }\n}"
  },
  {
    "name": "UpdateDocument",
    "source": "mutation UpdateDocument($input: UpdateDocumentInput!) {\n  updateDocument(input: $input) {\n    id\n    scope\n    projectId\n    parentId\n    title\n    body\n    tags\n    visibility\n    visibleUserIds\n    templateId\n    version\n    createdAt\n    updatedAt\n    createdBy\n    updatedBy\n    shareToken\n    uri\n    comments { id authorId authorName body createdAt }\n  }\n}"
  },
  {
    "name": "UpdateExpert",
    "source": "mutation UpdateExpert($input: UpdateExpertInput!) {\n  updateExpert(input: $input) {\n    id\n    name\n    avatar\n    description\n    job\n    baseRole\n    model\n    effort\n    tools\n    approvalPolicy\n    skills\n    skillIds\n    monthlyTokenBudget\n    monthlyCostBudgetUsd\n    defaultProjectId\n    defaultWorkdir\n    permissions {\n      editRoles\n      useRoles\n    }\n    canCallExpertIds\n    enabled\n    templateId\n    createdBy\n    createdAt\n    updatedAt\n    version\n    canEdit\n    canUse\n  }\n}"
  },
  {
    "name": "UpdateGoal",
    "source": "mutation UpdateGoal($input: UpdateGoalInput!) {\n  updateGoal(input: $input) {\n    id title description status priority ownerId periodStart periodEnd parentId\n    projectIds milestoneIds initiativeIds progress createdAt updatedAt version\n    keyResults { id title current target unit percent }\n  }\n}"
  },
  {
    "name": "UpdateInitiative",
    "source": "mutation UpdateInitiative($input: UpdateInitiativeInput!) {\n  updateInitiative(input: $input) { id title description status priority ownerId targetDate projectIds parentId version createdAt updatedAt createdBy projects { id name } }\n}"
  },
  {
    "name": "UpdateIntakeForm",
    "source": "mutation UpdateIntakeForm($input: UpdateIntakeFormInput!) {\n  updateIntakeForm(input: $input) {\n    id\n    workspaceId\n    projectId\n    token\n    title\n    description\n    fields {\n      key\n      label\n      type\n      required\n      placeholder\n      options\n      maxLength\n    }\n    enabled\n    turnstileRequired\n    createdAt\n    createdBy\n    updatedAt\n    version\n    submitCount\n    lastSubmittedAt\n  }\n}"
  },
  {
    "name": "UpdateMcpConnector",
    "source": "mutation UpdateMcpConnector($input: UpdateMcpConnectorInput!) {\n  updateMcpConnector(input: $input) {\n    id\n    name\n    url\n    description\n    enabled\n    allowedTools\n    readOnly\n    approvalPolicy\n    allowedRoles\n    credentialPolicy\n    credentialEnvVar\n    createdAt\n    updatedAt\n    version\n    createdBy\n  }\n}"
  },
  {
    "name": "UpdateMemory",
    "source": "mutation UpdateMemory($input: UpdateMemoryInput!) {\n  updateMemory(input: $input) {\n    id\n    scope\n    expertId\n    kind\n    content\n    enabled\n    alwaysInject\n    provenance {\n      sourceType\n      sourceTaskId\n      sourceRunId\n      sourceActivityId\n      sourceUri\n    }\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "UpdateMergeSelection",
    "source": "mutation UpdateMergeSelection($id: ID!, $selection: MergeSelectionInput!, $expectedVersion: Int) {\n  updateMergeSelection(id: $id, selection: $selection, expectedVersion: $expectedVersion) {\n    id\n    status\n    version\n    selection { addedTaskIds modified }\n    diff {\n      addedTasks { taskId title }\n      modifiedTasks { taskId title fields { field } }\n      conflicts { taskId field resolved }\n    }\n  }\n}"
  },
  {
    "name": "UpdateMilestone",
    "source": "mutation UpdateMilestone($input: UpdateMilestoneInput!) {\n  updateMilestone(input: $input) {\n    id\n    projectId\n    title\n    description\n    targetDate\n    order\n    version\n  }\n}"
  },
  {
    "name": "UpdateModule",
    "source": "mutation UpdateModule($input: UpdateModuleInput!) {\n  updateModule(input: $input) {\n    id\n    projectId\n    title\n    description\n    leadId\n    memberIds\n    status\n    startDate\n    targetDate\n    version\n    createdAt\n    updatedAt\n    progress {\n      total\n      todo\n      inProgress\n      review\n      done\n      percent\n    }\n  }\n}"
  },
  {
    "name": "UpdateProjectCustomField",
    "source": "mutation UpdateProjectCustomField($input: UpdateProjectCustomFieldInput!) {\n  updateProjectCustomField(input: $input) {\n    id\n    projectId\n    name\n    type\n    options\n    required\n    defaultValue\n    appliesToTypeIds\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateProjectEstimateSystem",
    "source": "mutation UpdateProjectEstimateSystem($projectId: ID!, $estimateSystem: EstimateSystem!) {\n  updateProjectEstimateSystem(projectId: $projectId, estimateSystem: $estimateSystem) {\n    id\n    name\n    areaId\n    description\n    overview\n    estimateSystem\n    createdAt\n  }\n}"
  },
  {
    "name": "UpdateProjectOverview",
    "source": "mutation UpdateProjectOverview($projectId: ID!, $overview: String!) {\n  updateProjectOverview(projectId: $projectId, overview: $overview) {\n    id\n    name\n    areaId\n    description\n    overview\n    createdAt\n  }\n}"
  },
  {
    "name": "UpdateProjectUpdate",
    "source": "mutation UpdateProjectUpdate($input: UpdateProjectUpdateInput!) {\n  updateProjectUpdate(input: $input) {\n    id\n    projectId\n    health\n    body\n    authorId\n    authorName\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "UpdateProjectUpdateReminder",
    "source": "mutation UpdateProjectUpdateReminder($input: UpdateProjectUpdateReminderInput!) {\n  updateProjectUpdateReminder(input: $input) {\n    projectId\n    enabled\n    cron\n    timezone\n    lastReminderKey\n    lastRemindedAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateProjectWorkflowSettings",
    "source": "mutation UpdateProjectWorkflowSettings($input: UpdateProjectWorkflowSettingsInput!) {\n  updateProjectWorkflowSettings(input: $input) {\n    projectId\n    triageEnabled\n    autoCompleteChildrenOnParentDone\n    autoCompleteParentOnAllChildrenDone\n    timeTrackingEnabled\n    statusDisplay { status category label color order }\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "UpdateProposal",
    "source": "mutation UpdateProposal($input: UpdateProposalInput!) {\n  updateProposal(input: $input) {\n    id\n    projectId\n    title\n    goal\n    status\n    parentId\n    createdAt\n    updatedAt\n    version\n    uri\n  }\n}"
  },
  {
    "name": "UpdateRecord",
    "source": "mutation UpdateRecord($input: UpdateRecordInput!) {\n  updateRecord(input: $input) { id tableId values createdAt updatedAt version }\n}"
  },
  {
    "name": "UpdateReference",
    "source": "mutation UpdateReference($input: UpdateReferenceInput!) {\n  updateReference(input: $input) {\n    id\n    projectId\n    content\n    url\n    category\n    tags\n    note\n    status\n    snapshot {\n      status\n      title\n      finalUrl\n      fetchedAt\n      bytes\n      hash\n      error\n      contentUrl\n    }\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "UpdateRetroEntry",
    "source": "mutation UpdateRetroEntry($input: UpdateRetroEntryInput!) {\n  updateRetroEntry(input: $input) {\n    id\n    projectId\n    title\n    phase\n    kind\n    background\n    cause\n    conclusion\n    links\n    createdAt\n    updatedAt\n    createdBy\n  }\n}"
  },
  {
    "name": "UpdateRule",
    "source": "mutation UpdateRule($input: UpdateRuleInput!) {\n  updateRule(input: $input) {\n    id name description projectId enabled templateId createdBy createdAt updatedAt version\n    trigger { event fromStatus toStatus priority tag }\n    conditions { statuses priorities tags projectId query }\n    actions { type value fieldId fieldValue }\n  }\n}"
  },
  {
    "name": "UpdateSavedView",
    "source": "mutation UpdateSavedView($input: UpdateSavedViewInput!) {\n  updateSavedView(input: $input) {\n    id\n    scope\n    projectId\n    name\n    description\n    groupBy\n    sortBy\n    sortDirection\n    layout\n    isShared\n    pinned\n    version\n  }\n}"
  },
  {
    "name": "UpdateSkill",
    "source": "mutation UpdateSkill($input: UpdateSkillInput!) {\n  updateSkill(input: $input) {\n    id\n    workspaceId\n    projectId\n    name\n    description\n    instructions\n    enabled\n    version\n    createdBy\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateTask",
    "source": "mutation UpdateTask($input: UpdateTaskInput!) {\n  updateTask(input: $input) {\n    id\n    title\n    notes\n    bucket\n    status\n    priority\n    projectId\n    proposalId\n    parentId\n    cycleId\n    moduleIds\n    typeId\n    customFields\n    estimate\n    trackedMinutes\n    dueDate\n    tags\n    pinned\n    completedAt\n    assigneeId\n    reporterId\n    version\n    updatedAt\n    claimedBy\n    claimedAt\n    blockedBy\n    blockers\n    team {\n      role\n      assignee\n      kind\n      modelId\n    }\n  }\n}"
  },
  {
    "name": "UpdateTaskComment",
    "source": "mutation UpdateTaskComment($input: UpdateTaskCommentInput!) {\n  updateTaskComment(input: $input) {\n    id\n    taskId\n    parentCommentId\n    authorId\n    authorKind\n    authorName\n    body\n    mentions\n    version\n    createdAt\n    updatedAt\n    deletedAt\n  }\n}"
  },
  {
    "name": "UpdateTaskRecurrence",
    "source": "mutation UpdateTaskRecurrence($input: UpdateTaskRecurrenceInput!) {\n  updateTaskRecurrence(input: $input) {\n    id name cron timezone frequency enabled nextRunAt lastRunAt lastCreatedTaskId createdBy createdAt updatedAt version\n    template { title notes projectId priority tags assigneeId }\n  }\n}"
  },
  {
    "name": "UpdateTaskType",
    "source": "mutation UpdateTaskType($input: UpdateTaskTypeInput!) {\n  updateTaskType(input: $input) {\n    id\n    projectId\n    name\n    icon\n    color\n    isDefault\n    version\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateTrashSettings",
    "source": "mutation UpdateTrashSettings($retentionDays: Int!) {\n  updateTrashSettings(retentionDays: $retentionDays) {\n    retentionDays\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateTriageRule",
    "source": "mutation UpdateTriageRule($input: UpdateTriageRuleInput!) {\n  updateTriageRule(input: $input) {\n    id\n    name\n    description\n    enabled\n    order\n    version\n    conditions { origins priorities tags keywords projectId }\n    actions { assigneeId addTags priority projectId expertId }\n    createdAt\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateWebhookEndpoint",
    "source": "mutation UpdateWebhookEndpoint($input: UpdateWebhookEndpointInput!) {\n  updateWebhookEndpoint(input: $input) {\n      id\n      workspaceId\n      name\n      url\n      events\n      projectIds\n      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }\n      enabled\n      createdAt\n      updatedAt\n      createdBy\n      version\n  }\n}"
  },
  {
    "name": "UpdateWorkloadCapacity",
    "source": "mutation UpdateWorkloadCapacity($input: UpdateWorkloadCapacityInput!) {\n  updateWorkloadCapacity(input: $input) {\n    defaultWeeklyHours\n    memberWeeklyHours\n    updatedAt\n  }\n}"
  },
  {
    "name": "UpdateWorklog",
    "source": "mutation UpdateWorklog($input: UpdateWorklogInput!) {\n  updateWorklog(input: $input) {\n    id\n    workspaceId\n    taskId\n    userId\n    startedAt\n    endedAt\n    durationMinutes\n    note\n    createdAt\n    updatedAt\n    version\n  }\n}"
  },
  {
    "name": "Workload",
    "source": "query Workload($from: String, $to: String, $projectId: ID) {\n  workload(from: $from, to: $to, projectId: $projectId) {\n    generatedAt\n    from\n    to\n    totalTrackedMinutes\n    rows {\n      assigneeId\n      assigneeName\n      taskCount\n      openTaskCount\n      overdueCount\n      dueThisWeek\n      trackedMinutes\n      estimateMinutes\n      loadMinutes\n      capacityMinutes\n      utilizationPercent\n      tone\n      tasks {\n        taskId\n        title\n        status\n        priority\n        dueDate\n        projectId\n        estimate\n        trackedMinutes\n      }\n    }\n  }\n}"
  },
  {
    "name": "WorkloadCapacity",
    "source": "query WorkloadCapacity {\n  workloadCapacity {\n    defaultWeeklyHours\n    memberWeeklyHours\n    updatedAt\n  }\n}"
  },
  {
    "name": "WorklogReport",
    "source": "query WorklogReport($filter: WorklogFilterInput) {\n  worklogReport(filter: $filter) {\n    totalMinutes\n    worklogCount\n    byUser {\n      userId\n      userName\n      totalMinutes\n      worklogCount\n    }\n    byTask {\n      taskId\n      taskTitle\n      projectId\n      totalMinutes\n      worklogCount\n    }\n    byDay {\n      date\n      totalMinutes\n      worklogCount\n    }\n  }\n}"
  },
  {
    "name": "WorkspaceAuditLog",
    "source": "query WorkspaceAuditLog(\n  $action: String\n  $projectId: ID\n  $actor: String\n  $targetType: String\n  $targetId: String\n  $from: String\n  $to: String\n  $limit: Int\n  $offset: Int\n) {\n  workspaceAuditLog(\n    action: $action\n    projectId: $projectId\n    actor: $actor\n    targetType: $targetType\n    targetId: $targetId\n    from: $from\n    to: $to\n    limit: $limit\n    offset: $offset\n  ) {\n    total\n    events {\n      id\n      at\n      actorId\n      actorName\n      actorKind\n      action\n      targetType\n      targetId\n      workspaceId\n      projectId\n      detail\n    }\n  }\n}"
  }
]
