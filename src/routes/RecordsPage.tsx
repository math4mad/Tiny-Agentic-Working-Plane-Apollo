/**
 * Tables / Records 轻量结构化记录页面（Asana P1-13）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Database, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  createRecordApi,
  createRecordTableApi,
  deleteRecordApi,
  deleteRecordTableApi,
  fetchRecords,
  fetchRecordTables,
  importRecordsCsvApi,
  type RecordRow,
  type RecordTable,
} from '@/api/records'

const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'multi_select', 'boolean', 'url', 'task_reference'] as const
interface FieldDraft { name: string; type: string; options: string; required: boolean }

export function RecordsPage() {
  const { tText } = useT()
  const [tables, setTables] = useState<RecordTable[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [records, setRecords] = useState<RecordRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tableName, setTableName] = useState('')
  const [fields, setFields] = useState<FieldDraft[]>([
    { name: '名称', type: 'text', options: '', required: true },
    { name: '状态', type: 'select', options: 'todo, doing, done', required: false },
  ])
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [csv, setCsv] = useState('')

  const selected = tables.find((table) => table.id === selectedId) ?? null

  const loadTables = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await fetchRecordTables()
      setTables(list)
      setSelectedId((current) => current ?? list[0]?.id ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载 Record 表失败'))
    } finally { setLoading(false) }
  }, [tText])

  const loadRecords = useCallback(async (tableId: string): Promise<void> => {
    try {
      setRecords(await fetchRecords(tableId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载记录失败'))
    }
  }, [tText])

  useEffect(() => { void loadTables() }, [loadTables])
  useEffect(() => { if (selectedId !== null) void loadRecords(selectedId) }, [selectedId, loadRecords])
  useEffect(() => { setDraftValues({}); setCsv('') }, [selectedId])

  const createTable = async (): Promise<void> => {
    if (tableName.trim().length === 0) { setError(tText('表名称不能为空')); return }
    setBusy(true)
    setError(null)
    try {
      const table = await createRecordTableApi({
        name: tableName.trim(),
        fields: fields.filter((field) => field.name.trim().length > 0).map((field) => ({
          name: field.name.trim(),
          type: field.type,
          options: field.options.split(',').map((item) => item.trim()).filter(Boolean),
          required: field.required,
        })),
      })
      setTableName('')
      setSelectedId(table.id)
      await loadTables()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建表失败'))
    } finally { setBusy(false) }
  }

  const createRow = async (): Promise<void> => {
    if (selected === null) return
    setBusy(true)
    setError(null)
    try {
      const values: Record<string, unknown> = {}
      for (const field of selected.fields) {
        const raw = draftValues[field.id] ?? ''
        if (field.type === 'boolean') values[field.id] = raw === 'on' || raw === 'true'
        else if (field.type === 'number') values[field.id] = raw.trim().length > 0 ? Number(raw) : null
        else if (field.type === 'multi_select') values[field.id] = raw.split(',').map((item) => item.trim()).filter(Boolean)
        else values[field.id] = raw.trim().length > 0 ? raw.trim() : null
      }
      await createRecordApi(selected.id, values)
      setDraftValues({})
      await loadRecords(selected.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建记录失败'))
    } finally { setBusy(false) }
  }

  const importCsv = async (): Promise<void> => {
    if (selected === null || csv.trim().length === 0) return
    setBusy(true)
    setError(null)
    try {
      const result = await importRecordsCsvApi(selected.id, csv)
      setNotice(`${tText('CSV 导入')} ${result.imported} ${tText('条')}${result.errors.length > 0 ? ` · ${result.errors.slice(0, 2).join('; ')}` : ''}`)
      setCsv('')
      await loadRecords(selected.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('导入 CSV 失败'))
    } finally { setBusy(false) }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <Database className="size-5 text-primary" />
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{tText('Tables / Records')}</h1>
          <Button variant="outline" size="xs" className="ml-auto gap-1" onClick={() => void loadTables()}>
            <RefreshCw className="size-3" />{tText('刷新')}
          </Button>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">
          {tText('Workspace 级结构化记录：自定义字段类型、任务引用与 CSV 导入。')}
        </p>
        {error !== null && <div className="mb-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</div>}
        {notice !== null && <div className="mb-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-400">{notice}</div>}

        <section className="mb-3 rounded-xl border border-border/70 bg-card/70 p-3 text-[11.5px]">
          <div className="flex flex-wrap gap-2">
            <input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder={tText('新表名称')} className="h-7 w-44 rounded-md border border-border/70 bg-card px-2" />
            <Button size="xs" disabled={busy} onClick={() => void createTable()}>{tText('创建表')}</Button>
            <span className="self-center text-[10.5px] text-muted-foreground">{tText('字段')}</span>
            <Button variant="outline" size="xs" onClick={() => setFields((list) => [...list, { name: '', type: 'text', options: '', required: false }])}>
              <Plus className="size-3" />{tText('添加字段')}
            </Button>
          </div>
          <div className="mt-2 flex flex-col gap-1">
            {fields.map((field, index) => (
              <div key={index} className="flex flex-wrap items-center gap-1">
                <input value={field.name} onChange={(e) => setFields((list) => list.map((f, i) => i === index ? { ...f, name: e.target.value } : f))} placeholder={tText('字段名')} className="h-6 w-28 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                <select value={field.type} onChange={(e) => setFields((list) => list.map((f, i) => i === index ? { ...f, type: e.target.value } : f))} className="h-6 rounded border border-border/70 bg-card px-1 text-[10.5px]">
                  {FIELD_TYPES.map((type) => <option key={type}>{type}</option>)}
                </select>
                <input value={field.options} onChange={(e) => setFields((list) => list.map((f, i) => i === index ? { ...f, options: e.target.value } : f))} placeholder={tText('选项（逗号分隔）')} className="h-6 w-36 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                <label className="flex items-center gap-1"><input type="checkbox" checked={field.required} onChange={(e) => setFields((list) => list.map((f, i) => i === index ? { ...f, required: e.target.checked } : f))} />{tText('必填')}</label>
                <Button variant="ghost" size="xs" className="h-6 text-destructive" onClick={() => setFields((list) => list.filter((_, i) => i !== index))}><Trash2 className="size-3" /></Button>
              </div>
            ))}
          </div>
        </section>

        {loading ? <p className="py-6 text-[13px] text-muted-foreground">{tText('正在加载表…')}</p> : (
          <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-1 overflow-y-auto pb-6">
              {tables.map((table) => (
                <div key={table.id} className="flex items-center gap-1">
                  <button type="button" onClick={() => setSelectedId(table.id)} className={`min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-left text-[12px] ${selectedId === table.id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent/50'}`}>
                    {table.name}
                  </button>
                  <Button variant="ghost" size="xs" className="h-6 text-destructive" onClick={() => void deleteRecordTableApi(table.id).then(() => { if (selectedId === table.id) setSelectedId(null); return loadTables() })}><Trash2 className="size-3" /></Button>
                </div>
              ))}
              {tables.length === 0 && <p className="text-[11px] text-muted-foreground">{tText('还没有 Record 表。')}</p>}
            </div>
            <div className="min-h-0 overflow-y-auto pb-6">
              {selected === null ? <p className="py-6 text-center text-[12px] text-muted-foreground">{tText('选择或创建一张表')}</p> : (
                <div className="flex flex-col gap-3">
                  <div className="rounded-xl border border-border/70 bg-card/70 p-3">
                    <h2 className="mb-2 text-[12.5px] font-semibold">{selected.name} · {tText('新增记录')}</h2>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selected.fields.map((field) => (
                        field.type === 'select' ? (
                          <select key={field.id} aria-label={field.name} value={draftValues[field.id] ?? ''} onChange={(e) => setDraftValues((v) => ({ ...v, [field.id]: e.target.value }))} className="h-7 rounded-md border border-border/70 bg-card px-1.5 text-[11px]">
                            <option value="">{field.name}</option>
                            {field.options.map((option) => <option key={option}>{option}</option>)}
                          </select>
                        ) : field.type === 'boolean' ? (
                          <label key={field.id} className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={(draftValues[field.id] ?? '') === 'true'} onChange={(e) => setDraftValues((v) => ({ ...v, [field.id]: e.target.checked ? 'true' : '' }))} />{field.name}</label>
                        ) : (
                          <input key={field.id} aria-label={field.name} value={draftValues[field.id] ?? ''} onChange={(e) => setDraftValues((v) => ({ ...v, [field.id]: e.target.value }))} placeholder={field.name} type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'} className="h-7 w-32 rounded-md border border-border/70 bg-card px-1.5 text-[11px]" />
                        )
                      ))}
                      <Button size="xs" disabled={busy} onClick={() => void createRow()}>{tText('保存记录')}</Button>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-border/70 bg-card/70">
                    <table className="w-full text-left text-[11px]">
                      <thead><tr className="border-b border-border/60 text-[10px] text-muted-foreground"><th className="px-2 py-1.5">{tText('记录')}</th>{selected.fields.map((f) => <th key={f.id} className="px-2 py-1.5">{f.name}</th>)}<th /></tr></thead>
                      <tbody>
                        {records.map((row) => (
                          <tr key={row.id} className="border-b border-border/40 last:border-b-0">
                            <td className="px-2 py-1.5 font-mono text-[10px] text-muted-foreground">{row.id.slice(0, 8)}</td>
                            {selected.fields.map((f) => <td key={f.id} className="px-2 py-1.5">{Array.isArray(row.values[f.id]) ? (row.values[f.id] as unknown[]).join(', ') : typeof row.values[f.id] === 'boolean' ? (row.values[f.id] ? '是' : '否') : String(row.values[f.id] ?? '')}</td>)}
                            <td className="px-2 py-1.5 text-right"><Button variant="ghost" size="xs" className="h-6 text-destructive" onClick={() => void deleteRecordApi(row.id).then(() => loadRecords(selected.id))}><Trash2 className="size-3" /></Button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-card/70 p-3">
                    <h3 className="mb-1.5 text-[12px] font-semibold">{tText('CSV 导入')}</h3>
                    <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={3} placeholder={`${selected.fields.map((f) => f.name).join(',')}\n...`} className="w-full rounded-md border border-border/70 bg-card p-2 font-mono text-[10.5px]" />
                    <Button size="xs" className="mt-1.5" disabled={busy || csv.trim().length === 0} onClick={() => void importCsv()}>{tText('导入 CSV')}</Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
