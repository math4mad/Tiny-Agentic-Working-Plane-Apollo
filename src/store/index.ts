import { configureStore } from '@reduxjs/toolkit'
import createSagaMiddleware from 'redux-saga'
import { activityReducer } from './activitySlice'
import { activitySaga } from './activitySaga'
import { todoReducer } from './todoSlice'
import { todoSaga } from './todoSaga'
import { uiReducer } from './uiSlice'
import { workspaceReducer } from './workspaceSlice'

/**
 * Redux store：任务数据、协作记录、工作区组织与界面状态都在这里。
 *
 * 任务与协作记录写路径由 redux-saga 负责（见 `todoSaga` / `activitySaga`），
 * 组件不直接调用 API；Area/Project 变化时写回 localStorage。
 */
const sagaMiddleware = createSagaMiddleware()

export const store = configureStore({
  reducer: {
    ui: uiReducer,
    todo: todoReducer,
    activity: activityReducer,
    workspace: workspaceReducer,
  },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(sagaMiddleware),
})

sagaMiddleware.run(todoSaga)
sagaMiddleware.run(activitySaga)

/** 全局状态类型。 */
export type RootState = ReturnType<typeof store.getState>

/** dispatch 类型，配合 `useAppDispatch` 使用。 */
export type AppDispatch = typeof store.dispatch

/** store 实例类型，配合 `useAppStore` 使用。 */
export type AppStore = typeof store
