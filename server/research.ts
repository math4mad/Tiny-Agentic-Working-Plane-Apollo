/**
 * B/S 模式的研究报告存储。
 *
 * 布局：`<workspace>/.agentworkingplane/Research/<id>.md`，索引在 `research.json`。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { summarizeMarkdown } from '../src/domain/activity'
import type { ResearchReport } from '../src/shared/workspaceApi'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  writeText,
  writeTextAtomic,
} from './storage'

/** 索引文件结构。 */
interface ResearchIndex {
  reports: ResearchReport[]
}

const INDEX_FILE = 'research.json'
const RESEARCH_DIR = 'Research'

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

/** 读取索引；缺失或损坏时返回空集合。 */
async function readIndex(): Promise<ResearchIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ResearchIndex> | null
  if (parsed === null || typeof parsed !== 'object') return { reports: [] }
  return {
    reports: Array.isArray(parsed.reports)
      ? parsed.reports.filter(
          (item): item is ResearchReport =>
            typeof item === 'object' &&
            item !== null &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            typeof item.file === 'string',
        )
      : [],
  }
}

/** 整体写回索引。 */
async function writeIndex(index: ResearchIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 全部研究报告（按时间倒序）。 */
export async function listResearch(): Promise<ResearchReport[]> {
  const index = await readIndex()
  return [...index.reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** 新建研究报告：正文写入 Research 文件夹。 */
export async function createResearch(input: { title: string; body: string }): Promise<ResearchReport> {
  const title = input.title.trim()
  const body = input.body.trim()
  if (title.length === 0) throw new Error('报告标题不能为空')
  if (body.length === 0) throw new Error('报告内容不能为空')

  return enqueue(async () => {
    const id = crypto.randomUUID()
    const file = `${RESEARCH_DIR}/${id}.md`
    await writeText(join(getDataDir(), file), body)

    const report: ResearchReport = {
      id,
      title,
      summary: summarizeMarkdown(body),
      file,
      createdAt: new Date().toISOString(),
    }
    const index = await readIndex()
    index.reports.push(report)
    await writeIndex(index)
    return report
  })
}

/** 按 id 读取旧 Research 报告元数据。 */
export async function getResearch(id: string): Promise<ResearchReport | null> {
  const index = await readIndex()
  return index.reports.find((item) => item.id === id) ?? null
}

/** 读取报告正文。 */
export async function readResearchBody(id: string): Promise<string> {
  const index = await readIndex()
  const report = index.reports.find((item) => item.id === id)
  if (!report) throw new Error('研究报告不存在或已被删除')
  return readFile(join(getDataDir(), report.file), 'utf8')
}
