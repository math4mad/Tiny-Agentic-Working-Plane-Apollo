/**
 * 本地目录句柄持久化（IndexedDB）。
 *
 * FileSystemDirectoryHandle 可被结构化克隆存入 IndexedDB；下次访问时读回句柄，
 * 用 `queryPermission()` 检查权限，必要时在用户手势里 `requestPermission()` 恢复访问。
 * 每个项目保存一个最近使用的目录句柄；浏览器不支持 / 隐私模式失败时静默降级。
 */
import type { LocalDirectoryHandleLike } from './localFiles'

const DB_NAME = 'working-plane-local-files'
const DB_VERSION = 1
const STORE_NAME = 'directory-handles'

/** 保存的目录句柄记录。 */
export interface SavedDirectoryHandle {
  handle: LocalDirectoryHandleLike
  name: string
  savedAt: string
}

/** 当前环境是否可用 IndexedDB。 */
export function isHandleStoreAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}

/** 打开句柄数据库（首次创建 object store）。 */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isHandleStoreAvailable()) {
      reject(new Error('IndexedDB 不可用'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('打开 IndexedDB 失败'))
    request.onblocked = () => reject(new Error('IndexedDB 被其他标签页阻塞'))
  })
}

/** 把 IDBRequest 包装成 Promise。 */
function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 请求失败'))
  })
}

/** 等待事务完成。 */
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 事务失败'))
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB 事务中止'))
  })
}

function isSavedDirectoryHandle(value: unknown): value is SavedDirectoryHandle {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<SavedDirectoryHandle>
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.savedAt === 'string' &&
    typeof candidate.handle === 'object' &&
    candidate.handle !== null &&
    typeof (candidate.handle as { values?: unknown }).values === 'function'
  )
}

/** 读取项目最近保存的目录句柄；不存在 / 不可用 / 失败返回 null。 */
export async function loadSavedDirectoryHandle(
  projectId: string,
): Promise<SavedDirectoryHandle | null> {
  if (!isHandleStoreAvailable()) return null
  try {
    const db = await openDatabase()
    try {
      const transaction = db.transaction(STORE_NAME, 'readonly')
      const value = await requestToPromise(
        transaction.objectStore(STORE_NAME).get(projectId) as IDBRequest<unknown>,
      )
      return isSavedDirectoryHandle(value) ? value : null
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

/** 保存项目最近使用的目录句柄（结构化克隆）；失败抛出由调用方决定是否忽略。 */
export async function saveDirectoryHandle(
  projectId: string,
  handle: LocalDirectoryHandleLike,
): Promise<SavedDirectoryHandle> {
  const saved: SavedDirectoryHandle = {
    handle,
    name: handle.name,
    savedAt: new Date().toISOString(),
  }
  const db = await openDatabase()
  try {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    transaction.objectStore(STORE_NAME).put(saved, projectId)
    await done
    return saved
  } finally {
    db.close()
  }
}

/** 删除项目保存的目录句柄。 */
export async function clearSavedDirectoryHandle(projectId: string): Promise<void> {
  if (!isHandleStoreAvailable()) return
  try {
    const db = await openDatabase()
    try {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const done = transactionDone(transaction)
      transaction.objectStore(STORE_NAME).delete(projectId)
      await done
    } finally {
      db.close()
    }
  } catch {
    // 清理失败不阻断界面。
  }
}
