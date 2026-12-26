/**
 * Web 端读取本地文件的客户端工具：
 * - Chromium 安全上下文下使用 File System Access API 的 `showDirectoryPicker()` 递归枚举目录；
 * - Firefox / Safari 使用 `<input webkitdirectory>` 的只读快照（`webkitRelativePath`）；
 * - 统一产出 `LocalFileEntry` 供本地浏览、预览与按需导入项目附件。
 *
 * 说明：这里使用结构化接口声明目录 / 文件句柄，避免依赖不同 TS/lib.dom 版本对
 * FileSystemDirectoryHandle 异步迭代器的类型支持。
 */

/** 遍历本地目录时跳过的重型 / 隐藏目录。 */
export const LOCAL_SKIP_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-server',
  'build',
  '.next',
  'coverage',
  '.cache',
  'target',
  'vendor',
])

/** 可视为文本、支持前端直接预览的扩展名。 */
export const LOCAL_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  'md',
  'markdown',
  'mdx',
  'txt',
  'json',
  'jsonc',
  'csv',
  'tsv',
  'yml',
  'yaml',
  'toml',
  'ini',
  'conf',
  'env',
  'log',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'py',
  'sh',
  'bash',
  'zsh',
  'sql',
  'graphql',
  'gql',
])

/** 单次最多读取的本地文件数，避免误选超大目录导致页面卡顿。 */
export const LOCAL_MAX_FILES = 2000

/** 本地文件条目（File 只持有浏览器授予的只读引用）。 */
export interface LocalFileEntry {
  key: string
  file: File
  name: string
  /** 相对所选文件夹的路径；单文件选择时为文件名。 */
  relativePath: string
  size: number
  lastModified: number
}

/** 目录 / 文件权限状态。 */
export type DirectoryPermissionState = 'granted' | 'prompt' | 'denied'

/** 权限模式。 */
export type DirectoryPermissionMode = 'read' | 'readwrite'

/** File System Access 目录句柄的最小结构。 */
export interface LocalDirectoryHandleLike {
  kind: string
  name: string
  values: () => AsyncIterableIterator<LocalFileHandleLike | LocalDirectoryHandleLike>
  queryPermission?: (options?: { mode?: DirectoryPermissionMode }) => Promise<DirectoryPermissionState>
  requestPermission?: (options?: { mode?: DirectoryPermissionMode }) => Promise<DirectoryPermissionState>
}

/** File System Access 文件句柄的最小结构。 */
export interface LocalFileHandleLike {
  kind: 'file'
  name: string
  getFile: () => Promise<File>
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite'
    id?: string
  }) => Promise<LocalDirectoryHandleLike>
}

/** 当前浏览器是否支持 File System Access API 的目录选择器（需安全上下文）。 */
export function supportsDirectoryPicker(): boolean {
  if (typeof window === 'undefined') return false
  const pickerWindow = window as DirectoryPickerWindow
  return window.isSecureContext && typeof pickerWindow.showDirectoryPicker === 'function'
}

/** 弹出目录选择器（只读权限）；必须在用户点击等手势回调里调用。 */
export async function showReadDirectoryPicker(
  id = 'working-plane-local-files',
): Promise<LocalDirectoryHandleLike> {
  const pickerWindow = window as DirectoryPickerWindow
  if (!supportsDirectoryPicker() || pickerWindow.showDirectoryPicker === undefined) {
    throw new Error('当前浏览器不支持 File System Access API 目录选择')
  }
  return pickerWindow.showDirectoryPicker({ mode: 'read', id })
}

/** 查询已保存目录句柄的当前权限（handle 无该方法时视为已授权）。 */
export async function queryDirectoryPermission(
  handle: LocalDirectoryHandleLike,
  mode: DirectoryPermissionMode = 'read',
): Promise<DirectoryPermissionState> {
  if (handle.queryPermission === undefined) return 'granted'
  try {
    return await handle.queryPermission({ mode })
  } catch {
    return 'prompt'
  }
}

/** 请求目录句柄权限；必须在用户点击等手势回调里调用（Chrome 122+ 可选「Allow on every visit」）。 */
export async function requestDirectoryPermission(
  handle: LocalDirectoryHandleLike,
  mode: DirectoryPermissionMode = 'read',
): Promise<DirectoryPermissionState> {
  if (handle.requestPermission === undefined) return 'granted'
  try {
    return await handle.requestPermission({ mode })
  } catch {
    return 'denied'
  }
}

/** FileSystemObserver 最小结构（Chrome 133+）。 */
export interface FileSystemObserverLike {
  observe(target: unknown, options?: { recursive?: boolean }): Promise<void>
  disconnect(): void
}

type FileSystemObserverConstructor = new (
  callback: (records: readonly unknown[], observer: FileSystemObserverLike) => void,
) => FileSystemObserverLike

interface FileSystemObserverWindow extends Window {
  FileSystemObserver?: FileSystemObserverConstructor
}

/** 当前浏览器是否支持 FileSystemObserver（Chrome 133+ 桌面）。 */
export function supportsFileSystemObserver(): boolean {
  if (typeof window === 'undefined') return false
  const observerWindow = window as FileSystemObserverWindow
  return typeof observerWindow.FileSystemObserver === 'function'
}

/** 创建 FileSystemObserver；不支持或构造失败时返回 null。 */
export function createFileSystemObserver(
  callback: (records: readonly unknown[]) => void,
): FileSystemObserverLike | null {
  if (typeof window === 'undefined') return null
  const observerWindow = window as FileSystemObserverWindow
  if (typeof observerWindow.FileSystemObserver !== 'function') return null
  try {
    return new observerWindow.FileSystemObserver((records) => callback(records))
  } catch {
    return null
  }
}

/** 拖拽目录的经典 FileSystemEntry 最小结构（`webkitGetAsEntry()`）。 */
export interface LegacyFileSystemEntryLike {
  isDirectory: boolean
  isFile: boolean
  name: string
  createReader?: () => {
    readEntries: (
      onSuccess: (entries: LegacyFileSystemEntryLike[]) => void,
      onError?: (error: unknown) => void,
    ) => void
  }
  file?: (onSuccess: (file: File) => void, onError?: (error: unknown) => void) => void
}

/** 从拖拽项获取经典 FileSystemEntry（目录 / 文件）。 */
export function getDropLegacyEntry(item: DataTransferItem): LegacyFileSystemEntryLike | null {
  const raw = item as DataTransferItem & {
    webkitGetAsEntry?: () => LegacyFileSystemEntryLike | null
  }
  if (typeof raw.webkitGetAsEntry !== 'function') return null
  try {
    return raw.webkitGetAsEntry()
  } catch {
    return null
  }
}

/** 从拖拽项获取 File System Access handle（Chromium 86+ / Chrome Android 132+）。 */
export function getDropFileSystemHandle(
  item: DataTransferItem,
): Promise<LocalFileHandleLike | LocalDirectoryHandleLike | null> {
  const raw = item as DataTransferItem & {
    getAsFileSystemHandle?: () => Promise<LocalFileHandleLike | LocalDirectoryHandleLike | null>
  }
  if (typeof raw.getAsFileSystemHandle !== 'function') return Promise.resolve(null)
  return raw.getAsFileSystemHandle().catch(() => null)
}

/** 递归读取拖拽进来的目录 / 文件条目（跨浏览器的只读快照快路径）。 */
export async function collectFilesFromDropEntries(
  roots: readonly LegacyFileSystemEntryLike[],
): Promise<{ entries: LocalFileEntry[]; truncated: boolean; rootName: string }> {
  const entries: LocalFileEntry[] = []
  let truncated = false

  const readFile = (entry: LegacyFileSystemEntryLike): Promise<File> =>
    new Promise((resolve, reject) => {
      if (typeof entry.file !== 'function') {
        reject(new Error('entry.file unavailable'))
        return
      }
      entry.file(resolve, reject)
    })

  const readChildren = async (entry: LegacyFileSystemEntryLike): Promise<LegacyFileSystemEntryLike[]> => {
    if (typeof entry.createReader !== 'function') return []
    const reader = entry.createReader()
    const all: LegacyFileSystemEntryLike[] = []
    for (;;) {
      const batch = await new Promise<LegacyFileSystemEntryLike[]>((resolve, reject) => {
        reader.readEntries(resolve, reject)
      })
      if (batch.length === 0) break
      all.push(...batch)
    }
    return all
  }

  const walk = async (entry: LegacyFileSystemEntryLike, prefix: string): Promise<void> => {
    if (truncated) return
    if (entry.isDirectory) {
      if (entry.name.startsWith('.') || LOCAL_SKIP_DIRS.has(entry.name.toLowerCase())) return
      const nextPrefix = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name
      let children: LegacyFileSystemEntryLike[] = []
      try {
        children = await readChildren(entry)
      } catch {
        return
      }
      for (const child of children) {
        if (truncated) return
        await walk(child, nextPrefix)
      }
      return
    }
    if (!entry.isFile) return
    if (entry.name.startsWith('.')) return
    if (entries.length >= LOCAL_MAX_FILES) {
      truncated = true
      return
    }
    try {
      const file = await readFile(entry)
      const relativePath = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name
      entries.push({
        key: relativePath,
        file,
        name: file.name.length > 0 ? file.name : entry.name,
        relativePath,
        size: file.size,
        lastModified: file.lastModified,
      })
    } catch {
      // 单个条目读取失败时跳过。
    }
  }

  for (const root of roots) {
    if (truncated) break
    await walk(root, '')
  }
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  const rootName = roots.length === 1 && roots[0].isDirectory ? roots[0].name : ''
  return { entries, truncated, rootName }
}

/** 是否为用户取消选择（`AbortError`）。 */
export function isAbortError(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'name' in cause &&
    (cause as { name?: unknown }).name === 'AbortError'
  )
}

/** 扩展名（小写、不含点）；没有扩展名返回空串。 */
export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase()
}

/** 是否 Markdown 文件（`kind=stage/research` 仅接受 `.md`）。 */
export function isMarkdownFilename(name: string): boolean {
  return extensionOf(name) === 'md'
}

/** 是否为可预览的文本类文件。 */
export function isTextFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = file.type.toLowerCase()
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  ) {
    return true
  }
  return LOCAL_TEXT_EXTENSIONS.has(extensionOf(file.name))
}

/** 路径中是否包含跳过目录或隐藏段（`.DS_Store` / `.git` 等）。 */
function shouldSkipPath(relativePath: string): boolean {
  return relativePath.split('/').some((segment) => {
    const lower = segment.toLowerCase()
    return LOCAL_SKIP_DIRS.has(lower) || segment.startsWith('.')
  })
}

/** 把 `<input type="file">` / 拖拽 / `webkitdirectory` 的 FileList 转为本地条目。 */
export function collectFilesFromFileList(files: FileList | readonly File[]): {
  entries: LocalFileEntry[]
  truncated: boolean
} {
  const entries: LocalFileEntry[] = []
  let truncated = false
  for (const file of Array.from(files)) {
    const withPath = file as File & { webkitRelativePath?: string }
    const rawPath = withPath.webkitRelativePath && withPath.webkitRelativePath.length > 0
      ? withPath.webkitRelativePath
      : file.name
    const relativePath = rawPath.replace(/\\/g, '/')
    if (shouldSkipPath(relativePath)) continue
    if (entries.length >= LOCAL_MAX_FILES) {
      truncated = true
      break
    }
    entries.push({
      key: relativePath,
      file,
      name: file.name,
      relativePath,
      size: file.size,
      lastModified: file.lastModified,
    })
  }
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return { entries, truncated }
}

/** 递归读取 File System Access 目录句柄；跳过隐藏项 / 重型目录，超过上限时截断。 */
export async function collectFilesFromDirectoryHandle(root: LocalDirectoryHandleLike): Promise<{
  entries: LocalFileEntry[]
  truncated: boolean
}> {
  const entries: LocalFileEntry[] = []
  let truncated = false

  const walk = async (dir: LocalDirectoryHandleLike, prefix: string): Promise<void> => {
    for await (const handle of dir.values()) {
      if (truncated) return
      if (handle.kind === 'directory') {
        const name = handle.name
        if (name.startsWith('.') || LOCAL_SKIP_DIRS.has(name.toLowerCase())) continue
        await walk(handle as LocalDirectoryHandleLike, prefix.length > 0 ? `${prefix}/${name}` : name)
      } else if (handle.kind === 'file') {
        const fileHandle = handle as LocalFileHandleLike
        const name = fileHandle.name
        if (name.startsWith('.') || LOCAL_SKIP_DIRS.has(name.toLowerCase())) continue
        if (entries.length >= LOCAL_MAX_FILES) {
          truncated = true
          return
        }
        try {
          const file = await fileHandle.getFile()
          const relativePath = prefix.length > 0 ? `${prefix}/${name}` : name
          entries.push({
            key: relativePath,
            file,
            name,
            relativePath,
            size: file.size,
            lastModified: file.lastModified,
          })
        } catch {
          // 单个文件无权限 / 已被删除时跳过，不影响整个目录。
        }
      }
    }
  }

  await walk(root, '')
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return { entries, truncated }
}
