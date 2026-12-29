/**
 * AI Meetings 轻入口页面（Asana P1-15）：粘贴会议记录 → 提取建议任务 → Human 确认创建。
 */
import { useCallback, useEffect, useState } from 'react'
import { Mic, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { acceptMeetingSuggestionsApi, extractMeetingCaptureApi, fetchMeetingCaptures, type MeetingCapture } from '@/api/meetings'
import { selectProjects } from '@/store/workspaceSelectors'
import { useAppSelector } from '@/store/hooks'

export function MeetingsPage() {
  const { tText } = useT()
  const projects = useAppSelector(selectProjects)
  const [captures, setCaptures] = useState<MeetingCapture[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [projectId, setProjectId] = useState('')
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState('')
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const selected = captures.find((item) => item.id === selectedId) ?? null

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await fetchMeetingCaptures()
      setCaptures(list)
      setSelectedId((current) => current ?? list[0]?.id ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载会议捕获失败'))
    }
  }, [tText])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (selected !== null) setSelectedSuggestions(selected.suggestions.map((item) => item.id).filter((id) => !selected.acceptedSuggestionIds.includes(id)))
  }, [selectedId]) // eslint-disable-line react-hooks/exhaustive-deps

  const extract = async (): Promise<void> => {
    if (projectId.length === 0) { setError(tText('请选择项目')); return }
    if (transcript.trim().length === 0) { setError(tText('请粘贴会议记录')); return }
    setBusy(true); setError(null); setNotice(null)
    try {
      const capture = await extractMeetingCaptureApi({ projectId, title: title.trim() || null, transcript })
      setTranscript(''); setTitle('')
      setSelectedId(capture.id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('提取建议任务失败'))
    } finally { setBusy(false) }
  }

  const accept = async (): Promise<void> => {
    if (selected === null || selectedSuggestions.length === 0) return
    setBusy(true); setError(null)
    try {
      const result = await acceptMeetingSuggestionsApi(selected.id, selectedSuggestions)
      setNotice(`${tText('已创建任务')} ${result.createdTaskIds.length} ${tText('个')}`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建任务失败'))
    } finally { setBusy(false) }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <Mic className="size-5 text-primary" />
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{tText('AI Meetings / 会议捕获')}</h1>
          <Button variant="outline" size="xs" className="ml-auto gap-1" onClick={() => void load()}><RefreshCw className="size-3" />{tText('刷新')}</Button>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">{tText('粘贴会议记录/转写，提取建议任务，由 Human 勾选确认后创建任务。')}</p>
        {error !== null && <div className="mb-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</div>}
        {notice !== null && <div className="mb-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-400">{notice}</div>}
        <section className="mb-3 rounded-xl border border-border/70 bg-card/70 p-3">
          <div className="flex flex-wrap gap-2">
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]">
              <option value="">{tText('选择项目')}</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tText('会议标题（可选）')} className="h-8 w-56 rounded-lg border border-border/70 bg-card px-2 text-[12px]" />
          </div>
          <textarea value={transcript} onChange={(e) => setTranscript(e.target.value)} rows={5} placeholder={tText('粘贴会议记录或转写…')} className="mt-2 w-full rounded-lg border border-border/70 bg-card p-2 text-[12px]" />
          <Button size="xs" className="mt-2" disabled={busy} onClick={() => void extract()}>{tText('提取建议任务')}</Button>
        </section>
        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden md:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-1 overflow-y-auto pb-6">
            {captures.map((capture) => (
              <button key={capture.id} type="button" onClick={() => setSelectedId(capture.id)} className={`truncate rounded-lg px-2 py-1.5 text-left text-[12px] ${selectedId === capture.id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent/50'}`}>{capture.title}</button>
            ))}
          </div>
          <div className="min-h-0 overflow-y-auto pb-6">
            {selected === null ? <p className="py-6 text-center text-[12px] text-muted-foreground">{tText('还没有会议捕获。')}</p> : (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-[13px] font-semibold">{selected.title}</h2>
                  <span className="text-[10.5px] text-muted-foreground">{selected.suggestions.length} {tText('条建议')}</span>
                  <Button size="xs" className="ml-auto" disabled={busy || selectedSuggestions.length === 0} onClick={() => void accept()}>{tText('确认创建所选任务')}</Button>
                </div>
                {selected.suggestions.map((suggestion) => {
                  const accepted = selected.acceptedSuggestionIds.includes(suggestion.id)
                  return (
                    <label key={suggestion.id} className={`flex items-start gap-2 rounded-xl border p-2.5 text-[11.5px] ${accepted ? 'border-emerald-500/30 bg-emerald-500/5 opacity-70' : 'border-border/70 bg-card/70'}`}>
                      <input type="checkbox" disabled={accepted} checked={accepted || selectedSuggestions.includes(suggestion.id)} onChange={(e) => setSelectedSuggestions((list) => e.target.checked ? [...list, suggestion.id] : list.filter((id) => id !== suggestion.id))} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{suggestion.title}</span>
                        <span className="mt-0.5 block whitespace-pre-wrap text-[10.5px] text-muted-foreground">{suggestion.notes}</span>
                        <span className="mt-0.5 block text-[10px] text-muted-foreground/75">{suggestion.priority}{suggestion.assigneeHint ? ` · ${suggestion.assigneeHint}` : ''}{accepted ? ` · ${tText('已创建')}` : ''}</span>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
