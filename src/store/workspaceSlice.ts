/**
 * 工作区切片：Area 与 Project（由服务端 GraphQL 按工作区持久化并共享）。
 *
 * 不再写入 localStorage；`workspaceId` 使用服务端 WorkspaceInfo.workspaceId，
 * 通过 `orgLoaded` 与工作区组织信息一起同步到 Redux。
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { Area, Project, WorkspaceOrganization } from '@/domain/workspace'

const initialState: WorkspaceOrganization = {
  workspaceId: '',
  name: '',
  areas: [],
  projects: [],
}

export const workspaceSlice = createSlice({
  name: 'workspace',
  initialState,
  reducers: {
    /** 加载当前工作区身份与 Area / Project 组织信息。 */
    orgLoaded(state, action: PayloadAction<WorkspaceOrganization>) {
      state.workspaceId = action.payload.workspaceId
      state.name = action.payload.name
      state.areas = action.payload.areas
      state.projects = action.payload.projects
    },

    /** 新建 Area（服务端创建成功后写入）。 */
    areaAdded(state, action: PayloadAction<Area>) {
      state.areas.push(action.payload)
    },

    /** 新建项目（服务端创建成功后写入）。 */
    projectAdded(state, action: PayloadAction<Project>) {
      state.projects.push(action.payload)
    },

    /** 更新项目 Overview 概览文字（服务端保存成功后写入）。 */
    projectOverviewUpdated(
      state,
      action: PayloadAction<{ projectId: string; overview: string }>,
    ) {
      const project = state.projects.find((item) => item.id === action.payload.projectId)
      if (project) project.overview = action.payload.overview
    },

    /** 服务端返回完整项目对象后替换（如估算系统更新）。 */
    projectUpdated(state, action: PayloadAction<Project>) {
      const index = state.projects.findIndex((item) => item.id === action.payload.id)
      if (index >= 0) state.projects[index] = action.payload
      else state.projects.push(action.payload)
    },
  },
})

export const workspaceActions = workspaceSlice.actions
export const workspaceReducer = workspaceSlice.reducer
