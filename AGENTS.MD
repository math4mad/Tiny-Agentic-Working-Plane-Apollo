# Tiny-Agentic-Working-Plane-Apollo（Tiny-Agentic-Working-Plane apollo server 重构版 ）

## 功能，样式目标App

/Users/mac/Programming/TinyJS/Tiny-Todo-Projects/Tiny-Agentic-Working-Plane

## 不同点

解决多用户共同使用问题， 探索b/s构架的实现

多用户类型 参考： https://chat.deepseek.com/share/5kjgsftit02jmcy8jd
.docs/B:S非项目管理必选 - DeepSeek.html

## 构架 渴望实现的技术点：

1.通过一次 请求发送， taskcard 和 多角色任务team 配置（plan,worker, reviewer etc）
2.多human的工作任务管理

## 技术栈

Tiny-Agentic-Working-Plane 的技术中将状态管理替换为 apollo-server, apollo-client

构建 brower/server的构架， 为多用户使用提供基础

1. https://www.apollographql.com/docs/react
2. https://www.apollographql.com/graphos/apollo-connectors
3. https://www.apollographql.com/apollo-mcp-server

## 步骤

1 结合网站www.apollographql.com 内容和 Tiny-Agentic-Working-Plane 给出评测和可行报告
2.最小实现
3.多步迁移

## 要求

- 每一步实现完， 需等我同意再进行下一步。
- 每一步都进行评估， 如果可行性不大， 即刻提出终止请求
