/** 内部辅助：占位校验，保持 rule.ts 导入路径稳定。 */
export function isValidAutomationTaskEvent(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0
}
