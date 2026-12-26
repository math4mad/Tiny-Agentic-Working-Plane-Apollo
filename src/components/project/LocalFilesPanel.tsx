/**
 * Local Files 页签：在浏览器端直接读取用户选择的本地文件夹 / 文件并预览，
 * 按需导入为当前项目的项目附件（general / stage / research）。
 *
 * - Chromium（安全上下文）：`showDirectoryPicker()` 递归读取目录，直接获得 File 引用；
 *   目录句柄存入 IndexedDB，下次打开可一键重新授权连接；Chrome 133+ 用 FileSystemObserver 监听变更；
 * - Firefox / Safari：`<input webkitdirectory>` / 拖拽目录（`webkitGetAsEntry`）只读快照；
 * - 读取与预览全部在浏览器本地完成，不上传服务器；点击「导入」才调用现有
 *   `uploadAttachment(projectId, file, kind)` 保存为项目附件；导入前按内容 SHA-256 去重。
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Eye, FileText, Files, FolderOpen, Search, Upload } from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Modal } from '@/components/ui/modal'
import { fetchAttachments, uploadAttachment } from '@/api/attachments'
import { MAX_ATTACHMENT_SIZE, type Attachment, type AttachmentKind } from '@/shared/attachmentApi'
import { useT, type MessageKey } from '@/i18n'
import { formatFileSize } from '@/lib/attachmentFormat'
import { cn } from '@/lib/utils'
import {
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  saveDirectoryHandle,
  type SavedDirectoryHandle,
} from '@/lib/localHandleStore'
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropEntries,
  collectFilesFromFileList,
  createFileSystemObserver,
  getDropFileSystemHandle,
  getDropLegacyEntry,
  isAbortError,
  isMarkdownFilename,
  isTextFile,
  LOCAL_MAX_FILES,
  queryDirectoryPermission,
  requestDirectoryPermission,
  showReadDirectoryPicker,
  supportsDirectoryPicker,
  supportsFileSystemObserver,
  type FileSystemObserverLike,
  type LegacyFileSystemEntryLike,
  type LocalDirectoryHandleLike,
  type LocalFileEntry,
} from '@/lib/localFiles'
import { Hint, PanelShell, PanelToolbar, SortToggle } from './ProjectPanels'

/** 本地文件来源模式。 */
type LocalSourceMode = 'directory-handle' | 'directory-snapshot' | 'files'

/** 导入分类选项。 */
const KIND_OPTIONS: ReadonlyArray<{ value: AttachmentKind; label: MessageKey }> = [
  { value: 'general', label: '普通附件' },
  { value: 'stage', label: 'Stage 文档' },
  { value: 'research', label: 'Research 报告' },
]

/** 本地文件来源可读标签（i18n key）。 */
function sourceModeLabel(mode: LocalSourceMode): MessageKey {
  if (mode === 'directory-handle') return 'File System Access API（只读）'
  if (mode === 'directory-snapshot') return '文件夹快照（只读）'
  return '已选文件'
}

/** 本地文件是否可内联预览（Markdown / 文本）。 */
function isPreviewableText(entry: LocalFileEntry): boolean {
  return isTextFile(entry.file)
}

/** 计算 Blob / File 的 SHA-256（导入去重校验）。 */
async function digestOfBlob(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || typeof crypto.subtle === 'undefined') {
    throw new Error('当前环境不支持 Web Crypto')
  }
  const buffer = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** 本地文件的去重签名（文件名小写 + 大小）。 */
function dedupeSignature(name: string, size: number): string {
  return `${name.toLowerCase()}::${size}`
}

/** Local Files 页签属性。 */
export interface LocalFilesPanelProps {
  projectId: string
}

/** Local Files：浏览器端读取本地文件并导入项目附件。 */
export function LocalFilesPanel({ projectId }: LocalFilesPanelProps) {
  const { t, locale } = useT()
  const [canUseDirectoryPicker] = useState(() => supportsDirectoryPicker())
  const [observerSupported] = useState(() => supportsFileSystemObserver())
  const [entries, setEntries] = useState<LocalFileEntry[]>([])
  const [sourceName, setSourceName] = useState<string>('')
  const [sourceMode, setSourceMode] = useState<LocalSourceMode | null>(null)
  const [activeHandle, setActiveHandle] = useState<LocalDirectoryHandleLike | null>(null)
  const [savedDirectory, setSavedDirectory] = useState<SavedDirectoryHandle | null>(null)
  const [observerChanges, setObserverChanges] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [loadingLocal, setLoadingLocal] = useState(false)
  const [query, setQuery] = useState('')
  const [descending, setDescending] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [kind, setKind] = useState<AttachmentKind>('general')
  const [importing, setImporting] = useState<{ done: number; total: number; name: string } | null>(
    null,
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<LocalFileEntry | null>(null)
  const [previewText, setPreviewText] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const dirInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragDepth = useRef(0)
  const previewSeq = useRef(0)
  const digestCacheRef = useRef(new Map<string, string>())
  const openDirectoryHandleRef = useRef<
    (
      handle: LocalDirectoryHandleLike,
      options: { remember: boolean; preserveSelection?: boolean },
    ) => Promise<void>
  >(async () => undefined)

  // webkitdirectory 不在 React 的 JSX 类型里，挂载时通过原生属性设置。
  useEffect(() => {
    dirInputRef.current?.setAttribute('webkitdirectory', '')
  }, [])

  const applySelection = (
    nextEntries: LocalFileEntry[],
    name: string,
    mode: LocalSourceMode,
    wasTruncated: boolean,
    handle: LocalDirectoryHandleLike | null = null,
    preserveSelection = false,
  ): void => {
    setEntries(nextEntries)
    setSourceName(name)
    setSourceMode(mode)
    setActiveHandle(handle)
    setTruncated(wasTruncated)
    setObserverChanges(0)
    setSelected((current) => {
      if (!preserveSelection) return new Set()
      const keys = new Set(nextEntries.map((entry) => entry.key))
      return new Set([...current].filter((key) => keys.has(key)))
    })
    if (!preserveSelection) setPreview(null)
    setNotice(null)
    setError(null)
  }

  const openDirectoryHandle = async (
    handle: LocalDirectoryHandleLike,
    options: { remember: boolean; preserveSelection?: boolean },
  ): Promise<void> => {
    setLoadingLocal(true)
    setError(null)
    try {
      const { entries: collected, truncated: wasTruncated } =
        await collectFilesFromDirectoryHandle(handle)
      applySelection(
        collected,
        handle.name,
        'directory-handle',
        wasTruncated,
        handle,
        options.preserveSelection === true,
      )
      if (options.remember) {
        try {
          const saved = await saveDirectoryHandle(projectId, handle)
          setSavedDirectory(saved)
          setNotice(
            t('已记住此文件夹，下次打开可一键重新连接（Chrome 122+ 可选择「每次访问时都允许」）'),
          )
        } catch {
          // 隐私模式 / 浏览器不支持结构化克隆时忽略，仍可在当前会话读取。
        }
      }
    } catch (cause) {
      setError(
        t('本地读取失败：{{error}}', {
          error: cause instanceof Error ? cause.message : String(cause),
        }),
      )
    } finally {
      setLoadingLocal(false)
    }
  }

  openDirectoryHandleRef.current = openDirectoryHandle

  // 恢复上次记住的本地文件夹：权限仍有效则自动读取，否则显示「重新连接」按钮。
  useEffect(() => {
    if (!canUseDirectoryPicker) return
    let alive = true
    void (async () => {
      const saved = await loadSavedDirectoryHandle(projectId)
      if (!alive || saved === null) return
      setSavedDirectory(saved)
      const permission = await queryDirectoryPermission(saved.handle, 'read')
      if (!alive || permission !== 'granted') return
      await openDirectoryHandleRef.current(saved.handle, { remember: false })
    })()
    return () => {
      alive = false
    }
    // 只在项目切换时恢复一次；通过 ref 使用最新的 openDirectoryHandle 闭包。
  }, [projectId, canUseDirectoryPicker])

  // 监听当前目录句柄的变化（Chrome 133+ FileSystemObserver），仅提示，不自动上传。
  useEffect(() => {
    if (activeHandle === null || !observerSupported) {
      setObserverChanges(0)
      return
    }
    let alive = true
    let observer: FileSystemObserverLike | null = null
    try {
      observer = createFileSystemObserver((records) => {
        if (!alive) return
        setObserverChanges((current) => current + Math.max(records.length, 1))
      })
      if (observer !== null) {
        void observer.observe(activeHandle, { recursive: true }).catch(() => undefined)
      }
    } catch {
      observer = null
    }
    return () => {
      alive = false
      if (observer !== null) {
        try {
          observer.disconnect()
        } catch {
          // 忽略断开失败。
        }
      }
    }
  }, [activeHandle, observerSupported])

  const reconnectSaved = async (): Promise<void> => {
    if (savedDirectory === null || loadingLocal) return
    setNotice(null)
    setError(null)
    const permission = await requestDirectoryPermission(savedDirectory.handle, 'read')
    if (permission !== 'granted') {
      setError(t('未获得本地文件夹读取权限，请重新选择文件夹。'))
      return
    }
    await openDirectoryHandle(savedDirectory.handle, { remember: false })
  }

  const forgetSaved = async (): Promise<void> => {
    setSavedDirectory(null)
    await clearSavedDirectoryHandle(projectId)
  }

  const rescanActiveDirectory = async (): Promise<void> => {
    if (activeHandle === null || loadingLocal) return
    await openDirectoryHandle(activeHandle, { remember: false, preserveSelection: true })
  }

  const handleDirectoryPick = async (): Promise<void> => {
    setNotice(null)
    setError(null)
    if (!canUseDirectoryPicker) {
      dirInputRef.current?.click()
      return
    }
    let dir: LocalDirectoryHandleLike
    try {
      dir = await showReadDirectoryPicker()
    } catch (cause) {
      if (!isAbortError(cause)) {
        setError(
          t('本地读取失败：{{error}}', {
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        )
      }
      return
    }
    await openDirectoryHandle(dir, { remember: true })
  }

  const handleFallbackDirectoryPick = (fileList: FileList | null): void => {
    if (fileList === null || fileList.length === 0) return
    const { entries: collected, truncated: wasTruncated } = collectFilesFromFileList(fileList)
    const firstPath = collected[0]?.relativePath ?? ''
    const rootName = firstPath.includes('/') ? firstPath.split('/')[0] : t('文件夹快照（只读）')
    applySelection(collected, rootName, 'directory-snapshot', wasTruncated)
    if (dirInputRef.current !== null) dirInputRef.current.value = ''
  }

  const handleFilePick = (fileList: FileList | null): void => {
    if (fileList === null || fileList.length === 0) return
    const { entries: collected, truncated: wasTruncated } = collectFilesFromFileList(fileList)
    applySelection(
      collected,
      collected.length === 1 ? (collected[0]?.name ?? '') : t('已选文件'),
      'files',
      wasTruncated,
    )
    if (fileInputRef.current !== null) fileInputRef.current.value = ''
  }

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const base =
      keyword.length === 0
        ? [...entries]
        : entries.filter(
            (entry) =>
              entry.relativePath.toLowerCase().includes(keyword) ||
              entry.name.toLowerCase().includes(keyword),
          )
    base.sort((a, b) => {
      const byPath = a.relativePath.localeCompare(b.relativePath)
      if (byPath === 0) return 0
      if (a.lastModified === b.lastModified) return byPath
      return (descending ? -1 : 1) * (a.lastModified - b.lastModified)
    })
    return base
  }, [descending, entries, query])

  const toggleOne = (key: string, checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((entry) => selected.has(entry.key))

  const toggleAll = (checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current)
      for (const entry of filtered) {
        if (checked) next.add(entry.key)
        else next.delete(entry.key)
      }
      return next
    })
  }

  const openPreview = (entry: LocalFileEntry): void => {
    setPreview(entry)
    setPreviewText(null)
    setPreviewError(null)
    const seq = previewSeq.current + 1
    previewSeq.current = seq
    if (!isPreviewableText(entry)) {
      setPreviewLoading(false)
      return
    }
    setPreviewLoading(true)
    void entry.file
      .text()
      .then((text) => {
        if (previewSeq.current === seq) setPreviewText(text)
      })
      .catch((cause: unknown) => {
        if (previewSeq.current === seq) {
          setPreviewError(
            t('读取本地文件内容失败：{{error}}', {
              error: cause instanceof Error ? cause.message : String(cause),
            }),
          )
        }
      })
      .finally(() => {
        if (previewSeq.current === seq) setPreviewLoading(false)
      })
  }

  const importEntries = async (targets: LocalFileEntry[]): Promise<void> => {
    if (targets.length === 0 || importing !== null) return
    setNotice(null)
    setError(null)
    const valid: LocalFileEntry[] = []
    let tooLarge = 0
    let wrongKind = 0
    for (const entry of targets) {
      if (entry.size > MAX_ATTACHMENT_SIZE) {
        tooLarge += 1
        continue
      }
      if ((kind === 'stage' || kind === 'research') && !isMarkdownFilename(entry.name)) {
        wrongKind += 1
        continue
      }
      valid.push(entry)
    }
    const kindLabel: MessageKey =
      KIND_OPTIONS.find((option) => option.value === kind)?.label ?? '普通附件'

    // 去重：与现有同分类附件按「同名 + 同大小」筛选候选，再比较 SHA-256 内容；
    // 同一批选择里同名同大小的重复文件也直接跳过。
    const existing = await fetchAttachments(projectId).catch(() => [] as Attachment[])
    const existingBySignature = new Map<string, Attachment[]>()
    for (const item of existing) {
      if (item.kind !== kind) continue
      const signature = dedupeSignature(item.filename, item.size)
      const list = existingBySignature.get(signature)
      if (list === undefined) existingBySignature.set(signature, [item])
      else list.push(item)
    }
    const batchSeen = new Set<string>()
    const accepted: LocalFileEntry[] = []
    let duplicates = 0
    for (const entry of valid) {
      const signature = dedupeSignature(entry.name, entry.size)
      if (batchSeen.has(signature)) {
        duplicates += 1
        continue
      }
      const candidates = existingBySignature.get(signature)
      if (candidates !== undefined && candidates.length > 0) {
        let duplicate = false
        try {
          const localDigest = await digestOfBlob(entry.file)
          for (const candidate of candidates) {
            let existingDigest = digestCacheRef.current.get(candidate.id)
            if (existingDigest === undefined) {
              const response = await fetch(candidate.url, {
                credentials: 'same-origin',
                cache: 'no-store',
              })
              if (!response.ok) throw new Error('读取已有附件失败')
              existingDigest = await digestOfBlob(await response.blob())
              digestCacheRef.current.set(candidate.id, existingDigest)
            }
            if (existingDigest === localDigest) {
              duplicate = true
              break
            }
          }
        } catch {
          // 同名同大小但无法校验内容时，按重复跳过，避免误上传。
          duplicate = true
        }
        if (duplicate) {
          duplicates += 1
          continue
        }
      }
      batchSeen.add(signature)
      accepted.push(entry)
    }

    const warnings: string[] = []
    if (tooLarge > 0) {
      warnings.push(
        t('有 {{n}} 个文件超过 {{mb}}MB 上限，已跳过', {
          n: tooLarge,
          mb: Math.round(MAX_ATTACHMENT_SIZE / (1024 * 1024)),
        }),
      )
    }
    if (wrongKind > 0) {
      warnings.push(t('Stage / Research 仅接受 .md 文件，已跳过 {{n}} 个文件', { n: wrongKind }))
    }
    if (duplicates > 0) {
      warnings.push(
        t('已跳过 {{n}} 个重复文件（{{kind}} 中已存在相同内容）', {
          n: duplicates,
          kind: t(kindLabel),
        }),
      )
    }
    if (accepted.length === 0) {
      setError(warnings.join(' ') || t('没有可导入的本地文件。'))
      return
    }

    setImporting({ done: 0, total: accepted.length, name: accepted[0].name })
    try {
      for (const [index, entry] of accepted.entries()) {
        setImporting({ done: index, total: accepted.length, name: entry.name })
        const created = await uploadAttachment(projectId, entry.file, kind)
        try {
          digestCacheRef.current.set(created.id, await digestOfBlob(entry.file))
        } catch {
          // 忽略缓存失败。
        }
      }
      const message = t('已导入 {{n}} 个文件为项目附件（{{kind}}）', {
        n: accepted.length,
        kind: t(kindLabel),
      })
      setNotice(warnings.length > 0 ? `${message}；${warnings.join(' ')}` : message)
    } catch (cause) {
      setError(
        t('导入失败：{{error}}', {
          error: cause instanceof Error ? cause.message : String(cause),
        }),
      )
    } finally {
      setImporting(null)
    }
  }

  const importSelected = (): void => {
    void importEntries(entries.filter((entry) => selected.has(entry.key)))
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)

    // 必须在事件回调同步阶段读取 items / entries / files，await 之后 DataTransfer 会失效。
    const items = Array.from(event.dataTransfer.items ?? [])
    const fileItems = items.filter((item) => item.kind === 'file')
    const legacyEntries: LegacyFileSystemEntryLike[] = []
    for (const item of fileItems) {
      const entry = getDropLegacyEntry(item)
      if (entry !== null) legacyEntries.push(entry)
    }
    const handlePromises = canUseDirectoryPicker
      ? fileItems.map((item) => getDropFileSystemHandle(item))
      : []
    const droppedFiles = Array.from(event.dataTransfer.files)

    void (async () => {
      setNotice(null)
      setError(null)
      // Chromium：优先拿拖拽目录的 FileSystemDirectoryHandle（可监听 / 记住）。
      if (handlePromises.length > 0) {
        const handles = await Promise.all(handlePromises)
        const directoryHandle = handles.find(
          (handle): handle is LocalDirectoryHandleLike =>
            handle !== null && handle.kind === 'directory',
        )
        if (directoryHandle !== undefined) {
          await openDirectoryHandle(directoryHandle, { remember: true })
          return
        }
      }
      // 通用 fallback：webkitGetAsEntry() 递归读取拖拽目录快照。
      if (legacyEntries.some((entry) => entry.isDirectory)) {
        setLoadingLocal(true)
        try {
          const result = await collectFilesFromDropEntries(legacyEntries)
          applySelection(
            result.entries,
            result.rootName.length > 0 ? result.rootName : t('已选文件'),
            'directory-snapshot',
            result.truncated,
          )
        } catch (cause) {
          setError(
            t('本地读取失败：{{error}}', {
              error: cause instanceof Error ? cause.message : String(cause),
            }),
          )
        } finally {
          setLoadingLocal(false)
        }
        return
      }
      if (droppedFiles.length > 0) handleFilePick(droppedFiles as unknown as FileList)
    })()
  }

  const busy = loadingLocal || importing !== null
  const selectedCount = entries.filter((entry) => selected.has(entry.key)).length
  const hint =
    entries.length === 0
      ? t('本地浏览')
      : `${sourceName} · ${sourceMode !== null ? t(sourceModeLabel(sourceMode)) : ''} · ${t('共 {{n}} 个文件', { n: entries.length })}`

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <PanelShell
        icon={FolderOpen}
        title={t('本地文件')}
        hint={hint}
        onRefresh={activeHandle !== null ? () => void rescanActiveDirectory() : undefined}
      >
        <input
          ref={dirInputRef}
          type="file"
          multiple
          className="hidden"
          aria-label={t('选择本地文件夹')}
          onChange={(event) => handleFallbackDirectoryPick(event.target.files)}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          aria-label={t('选择本地文件')}
          onChange={(event) => handleFilePick(event.target.files)}
        />

        <PanelToolbar>
          <Button
            size="sm"
            className="h-8"
            disabled={busy}
            onClick={() => void handleDirectoryPick()}
          >
            <FolderOpen className="size-3.5" />
            {t('选择文件夹')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <Files className="size-3.5" />
            {t('选择文件')}
          </Button>
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('搜索本地文件路径')}
              aria-label={t('搜索本地文件')}
              className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </div>
          <SortToggle
            descending={descending}
            onChange={setDescending}
            descendingLabel={t('最新')}
            ascendingLabel={t('最早')}
          />
        </PanelToolbar>

        {!canUseDirectoryPicker && (
          <p className="mx-2 mb-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[11px] leading-5 text-amber-700 dark:text-amber-400">
            {t(
              '当前浏览器不支持目录句柄（Firefox / Safari），将使用只读快照读取文件夹，刷新或重新打开后需要重新选择；Chrome / Edge 桌面可使用 File System Access API。',
            )}
          </p>
        )}

        {savedDirectory !== null && activeHandle === null && (
          <div className="mx-2 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-[11.5px]">
            <span className="min-w-0 flex-1">
              {t('上次使用的本地文件夹：{{name}}（刷新后需要重新授权读取）', {
                name: savedDirectory.name,
              })}
            </span>
            <Button
              size="xs"
              disabled={loadingLocal}
              onClick={() => void reconnectSaved()}
            >
              {t('重新连接文件夹')}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => void forgetSaved()}>
              {t('忘记文件夹')}
            </Button>
          </div>
        )}

        {observerChanges > 0 && (
          <div className="mx-2 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
            <span className="min-w-0 flex-1">
              {t('检测到本地文件发生变化（{{n}} 项变更），列表可能已过期', {
                n: observerChanges,
              })}
            </span>
            <Button
              size="xs"
              disabled={loadingLocal || activeHandle === null}
              onClick={() => void rescanActiveDirectory()}
            >
              {t('重新扫描')}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setObserverChanges(0)}>
              {t('忽略')}
            </Button>
          </div>
        )}

        <PanelToolbar>
          <label className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <span>{t('导入分类')}</span>
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as AttachmentKind)}
              disabled={importing !== null}
              aria-label={t('导入分类')}
              className="h-8 rounded-lg border border-border/70 bg-background/50 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </label>
          <Checkbox
            checked={allFilteredSelected}
            disabled={filtered.length === 0}
            aria-label={t('全选')}
            onCheckedChange={(checked) => toggleAll(checked === true)}
          />
          <span className="text-[11.5px] text-muted-foreground">{t('全选')}</span>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={busy || selectedCount === 0}
            onClick={importSelected}
          >
            <Upload className="size-3.5" />
            {t('导入选中 ({{n}})', { n: selectedCount })}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={busy || entries.length === 0}
            onClick={() => void importEntries(entries)}
          >
            <Upload className="size-3.5" />
            {t('导入全部')}
          </Button>
          {savedDirectory !== null && activeHandle !== null && (
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto text-muted-foreground"
              onClick={() => void forgetSaved()}
            >
              {t('忘记已记住的文件夹')}
            </Button>
          )}
        </PanelToolbar>

        {importing !== null && (
          <p className="px-2 pb-2 text-[11px] text-primary">
            {t('正在上传 {{name}}（{{done}}/{{total}}）…', {
              name: importing.name,
              done: importing.done + 1,
              total: importing.total,
            })}
          </p>
        )}
        {notice !== null && (
          <p className="mx-2 mb-2 rounded-lg bg-emerald-500/8 px-2.5 py-1.5 text-[11.5px] text-emerald-700 dark:text-emerald-400">
            {notice}
          </p>
        )}
        {error !== null && (
          <p className="mx-2 mb-2 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
            {error}
          </p>
        )}
        {truncated && (
          <p className="mx-2 mb-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            {t('仅读取前 {{n}} 个文件，其余已忽略', { n: LOCAL_MAX_FILES })}
          </p>
        )}

        {loadingLocal ? (
          <Hint>{t('正在读取本地文件…')}</Hint>
        ) : entries.length === 0 ? (
          <div
            className={cn(
              'mx-2 my-2 flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center transition-colors',
              dragging ? 'border-primary bg-primary/5' : 'border-border/70',
            )}
          >
            <FolderOpen className="size-6 text-muted-foreground/40" />
            <p className="text-[13px] font-medium">{t('尚未选择本地文件')}</p>
            <p className="max-w-100 text-[11.5px] leading-5 text-muted-foreground">
              {t(
                '点击「选择文件夹」或「选择文件」，也可以把文件或文件夹拖到这里；内容只在本浏览器读取，导入后才会保存到项目附件。',
              )}
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <Hint>{t('没有匹配「{{query}}」的本地文件。', { query: query.trim() })}</Hint>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60">
            {filtered.map((entry) => {
              const previewable = isPreviewableText(entry)
              return (
                <li
                  key={entry.key}
                  className="group flex items-start gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-accent/40"
                >
                  <Checkbox
                    checked={selected.has(entry.key)}
                    aria-label={t('选择 {{name}}', { name: entry.relativePath })}
                    className="mt-1 shrink-0"
                    onCheckedChange={(checked) => toggleOne(entry.key, checked === true)}
                  />
                  <button
                    type="button"
                    onClick={() => openPreview(entry)}
                    aria-label={t('预览 {{name}}', { name: entry.relativePath })}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted/40 text-muted-foreground">
                      <FileText className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px]">{entry.relativePath}</span>
                        {!previewable && (
                          <span className="shrink-0 rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">
                            {t('仅导入')}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[10.5px] text-muted-foreground">
                        {t('{{size}} · 修改于 {{time}}', {
                          size: formatFileSize(entry.size),
                          time: new Date(entry.lastModified).toLocaleString(locale),
                        })}
                      </span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="shrink-0 gap-1 text-muted-foreground"
                    onClick={() => openPreview(entry)}
                  >
                    <Eye className="size-3.5" />
                    {t('预览')}
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    className="shrink-0"
                    disabled={busy}
                    onClick={() => void importEntries([entry])}
                  >
                    <Upload className="size-3.5" />
                    {t('导入')}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </PanelShell>

      {preview !== null && (
        <Modal
          title={preview.name}
          subtitle={preview.relativePath}
          widthClass="max-w-3xl"
          onClose={() => setPreview(null)}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5"
                disabled={busy}
                onClick={() => void importEntries([preview])}
              >
                <Upload className="size-3.5" />
                {t('导入为项目附件')}
              </Button>
              <Button size="sm" onClick={() => setPreview(null)}>
                {t('关闭')}
              </Button>
            </>
          }
        >
          {!isPreviewableText(preview) ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-10 text-center">
              <FileText className="size-7 text-muted-foreground/50" />
              <p className="text-[13px] font-medium">{t('该文件类型不支持在线预览，可导入为项目附件后查看。')}</p>
              <p className="text-[11.5px] text-muted-foreground">
                {formatFileSize(preview.size)}
                {preview.file.type.length > 0 ? ` · ${preview.file.type}` : ''}
              </p>
            </div>
          ) : previewError !== null ? (
            <p className="text-[12px] text-destructive">{previewError}</p>
          ) : previewLoading ? (
            <p className="text-[12px] text-muted-foreground">{t('正在读取本地文件内容…')}</p>
          ) : isMarkdownFilename(preview.name) ? (
            <div className="max-h-[66vh] overflow-auto rounded-lg border border-border/60 bg-background p-4">
              <MarkdownView markdown={previewText ?? ''} />
            </div>
          ) : (
            <pre className="max-h-[66vh] overflow-auto rounded-lg border border-border/60 bg-muted/30 p-3 font-mono text-[11.5px] leading-5 whitespace-pre-wrap">
              {previewText ?? ''}
            </pre>
          )}
        </Modal>
      )}
    </div>
  )
}
