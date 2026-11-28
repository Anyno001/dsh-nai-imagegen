/**
 * Pure workbench helpers (draft persistence, 5x5 grid, tags, formatting).
 */
const WB_DRAFT_KEY = 'nai-imagegen:workbench-draft'
const WB_MAX_CHARACTERS = 6

function readWbDraft() {
  try {
    if (typeof localStorage === 'undefined') return {}
    const value = JSON.parse(localStorage.getItem(WB_DRAFT_KEY) || '{}')
    return value !== null && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

function writeWbDraft(draft) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WB_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    /* private mode or quota */
  }
}

let wbRowSeq = 0
const wbRowKey = () => `r${Date.now().toString(36)}${(wbRowSeq += 1)}`

const wbCellPoint = (col, row) => ({
  x: Number((col * 0.2 + 0.1).toFixed(2)),
  y: Number((row * 0.2 + 0.1).toFixed(2))
})

function wbCellOf(center) {
  if (center === null || typeof center !== 'object') return null
  const x = Number(center.x)
  const y = Number(center.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const col = Math.min(4, Math.max(0, Math.floor(x * 5)))
  const row = Math.min(4, Math.max(0, Math.floor(y * 5)))
  return { col, row, label: `${'ABCDE'[col]}${row + 1}` }
}

function wbPromptTags(text) {
  const source = String(text ?? '').trim()
  if (source === '') return ''
  const cjk = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/
  if (!cjk.test(source)) return source
  const labelled = source
    .split('\n')
    .map((line) => /^\s*(?:外观标签|标签|提示词|tags?|prompt)\s*[:：]\s*(.+)$/i.exec(line)?.[1]?.trim() ?? '')
    .filter((line) => line !== '' && !cjk.test(line))
  if (labelled.length > 0) return labelled.join(', ')
  const runs = source.match(/[A-Za-z0-9][A-Za-z0-9 _\-:'.()]*(?:,\s*[A-Za-z0-9][A-Za-z0-9 _\-:'.()]*)*/g) ?? []
  return runs
    .map((run) => run.trim().replace(/[.\s]+$/, ''))
    .filter((run) => /[A-Za-z]/.test(run) && /[ ,]/.test(run))
    .join(', ')
}

function wbLogTime(at) {
  const date = new Date(String(at ?? ''))
  if (Number.isNaN(date.getTime())) return String(at ?? '')
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function formatBytes(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`
  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}

function fmtCount(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-US') : '—'
}

function fmtDuration(seconds) {
  const n = Math.max(0, Math.round(Number(seconds) || 0))
  if (n < 60) return `${n}s`
  if (n < 3600) return `${Math.round(n / 60)} min`
  return `${Math.floor(n / 3600)} h ${Math.round((n % 3600) / 60)} min`
}

module.exports = {
  WB_DRAFT_KEY,
  WB_MAX_CHARACTERS,
  readWbDraft,
  writeWbDraft,
  wbRowKey,
  wbCellPoint,
  wbCellOf,
  wbPromptTags,
  wbLogTime,
  formatBytes,
  fmtCount,
  fmtDuration
}
