/**
 * 应用入口：挂载 Redux 与 TanStack Router。
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { ApolloProvider } from '@apollo/client/react'
import { RouterProvider } from '@tanstack/react-router'
import { MotionConfig } from 'motion/react'
import { apolloClient } from '@/apollo/client'
import { AuthGate } from '@/components/AuthGate'
import { store } from '@/store'
import { router } from '@/router'
import './index.css'

/**
 * 应用入口：Apollo Client 承载服务端任务数据，Redux 承载界面状态与本地任务视图。
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* 遵循系统「减弱动态效果」偏好；动画组件统一走 motion/react。 */}
    <MotionConfig reducedMotion="user">
      <ApolloProvider client={apolloClient}>
        <Provider store={store}>
          <AuthGate>
            <RouterProvider router={router} />
          </AuthGate>
        </Provider>
      </ApolloProvider>
    </MotionConfig>
  </StrictMode>,
)
