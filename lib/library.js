/**
 * dsh-nai-imagegen — attachment-library index.
 *
 * Keeps per-entry JSONL projections on disk (`<库名>.jsonl`) and answers keyword
 * queries (`nai_lookup`) and character roster queries (`nai_resolve`) against
 * them without flooding model context.
 *
 * Recognised source formats on rebuild / direct import:
 *   1. SillyTavern world-book JSONs (`{ entries: { "0": { uid, comment, key, content } } }`),
 *      matching either classic `附体*` names or canonical library names.
 *   2. nai-dbgen tag library envelopes (`{ schemaVersion: 1, kind: "tag", libraries, entries }`),
 *      such as `标签库.json` — automatically mapped onto canonical libraries
 *      (`标签库9.5`, `常规模板5.25`, `扩展库5.4`, `SEX模板9.2`) or custom names.
 *   3. nai-dbgen / plugin character envelopes (`{ schemaVersion: 1, kind: "character", groups, characters }`),
 *      such as `角色库.json` — indexed into `同人库8.5` (`ROSTER_LIBRARY`) so
 *      `nai_resolve` works seamlessly even without SillyTavern world books.
 */
import { mkdir, open, readFile, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { atomicWriteFile, fileRevision } from './json-store.js'
import { optionalNumber } from './num.js'

/** Per-JSONL parsed cache keyed by file path -> { stamp, entries }. */
const libraryCache = new Map()

/** Library name fragments recognised when mapping source files or tag sub-libraries. */
const SOURCE_PATTERNS = [
  { needle: '常规模板', library: '常规模板5.25' },
  { needle: '标签库', library: '标签库9.5' },
  { needle: '扩展库', library: '扩展库5.4' },
  { needle: '同人库', library: '同人库8.5' },
  { needle: '角色库', library: '同人库8.5' },
  { needle: 'sex模板', library: 'SEX模板9.2' },
  { needle: 'sex 模板', library: 'SEX模板9.2' },
  { needle: 's模板', library: 'SEX模板9.2' }
]

/** The character roster library, used by `nai_resolve`. */
export const ROSTER_LIBRARY = '同人库8.5'

/** Sanitize a custom library name into a safe filename stem. */
function safeLibraryName(name) {
  return String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Map a file name or sub-library label to one of the canonical library names, or `null`. */
export function canonicalLibraryOf(label) {
  const lower = String(label ?? '').toLowerCase()
  const compact = lower.replace(/\s+/g, '')
  for (const pattern of SOURCE_PATTERNS) {
    if (lower.includes(pattern.needle) || compact.includes(pattern.needle.replace(/\s+/g, ''))) {
      return pattern.library
    }
  }
  return null
}

/**
 * Which JSONL projections exist in a directory.
 * @param libraryDir - directory holding `<库名>.jsonl`.
 * @returns one row per library, sorted by name.
 */
export async function listLibraries(libraryDir) {
  let names = []
  try {
    names = await readdir(libraryDir)
  } catch {
    return []
  }
  const rows = []
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    const library = name.slice(0, -'.jsonl'.length)
    const entries = await readLibrary(libraryDir, library)
    rows.push({ library, entries: entries.length })
  }
  return rows.sort((a, b) => a.library.localeCompare(b.library, 'zh'))
}

/**
 * Read one projection into memory, cached by file revision so consecutive
 * searches do not re-read and JSON.parse all ~2,000 entries from disk.
 * @param libraryDir - directory holding `<库名>.jsonl`.
 * @param library - library name without the extension.
 * @returns the parsed entries; an empty array when the file is absent.
 */
async function readLibrary(libraryDir, library) {
  const file = join(libraryDir, `${library}.jsonl`)
  const stamp = await fileRevision(file)
  if (stamp === null) {
    libraryCache.delete(file)
    return []
  }
  const cached = libraryCache.get(file)
  if (cached !== undefined && cached.stamp === stamp) return cached.entries
  try {
    const text = await readFile(file, 'utf8')
    const entries = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        entries.push(JSON.parse(line))
      } catch {
        // A single damaged line must not lose the whole library.
      }
    }
    libraryCache.set(file, { stamp, entries })
    return entries
  } catch {
    return []
  }
}

/**
 * Rank one entry against a query.
 * @param entry - one projection row.
 * @param needle - the lowercased query.
 * @returns a score, or `-1` for no match at all.
 */
function score(entry, needle) {
  const title = String(entry.title ?? '').toLowerCase()
  const keys = String(entry.keys ?? '').toLowerCase()
  const body = String(entry.content ?? '').toLowerCase()
  if (title === needle) return 1000
  if (title.includes(needle)) return 500 - Math.min(200, title.length)
  if (keys.includes(needle)) return 300
  if (body.includes(needle)) return 100
  return -1
}

/**
 * Search one or all libraries.
 *
 * @param query - the search text. Treat a bare `.` as "everything" so a caller
 *   can page a whole library.
 * @param options - library directory, optional single-library restriction,
 *   result count, and how much of each body to return.
 * @returns ranked hits with a truncated body and the full body length.
 */
export async function lookup(query, options = {}) {
  const { libraryDir, library, limit = 8, full = false, maxChars = 1800 } = options
  const needle = String(query ?? '').trim().toLowerCase()
  if (!needle) return { hits: [], libraries: [] }
  const everything = needle === '.'

  const available = await listLibraries(libraryDir)
  const wanted = library ? available.filter((row) => row.library === library) : available
  if (wanted.length === 0) return { hits: [], libraries: available }

  const scored = []
  for (const row of wanted) {
    for (const entry of await readLibrary(libraryDir, row.library)) {
      const rank = everything ? 1 : score(entry, needle)
      if (rank < 0) continue
      scored.push({ rank, entry, library: row.library })
    }
  }
  scored.sort((a, b) => b.rank - a.rank || (a.entry.uid ?? 0) - (b.entry.uid ?? 0))

  const cappedLimit = Math.max(1, Math.floor(optionalNumber(limit) ?? 8))
  const hits = scored.slice(0, cappedLimit).map(({ entry, library: name }) => {
    const body = String(entry.content ?? '')
    return {
      library: name,
      uid: entry.uid ?? null,
      title: entry.title ?? '',
      keys: entry.keys ?? '',
      chars: body.length,
      content: full || body.length <= maxChars ? body : `${body.slice(0, maxChars)}\n…[截断，全文 ${body.length} 字符]`
    }
  })
  return { hits, total: scored.length, libraries: available }
}

/**
 * Resolve a character name to its library entry plus a first-glance tag line.
 *
 * @param name - a Chinese name, romanisation, or official tag fragment.
 * @param options - library directory and result count.
 * @returns ranked roster hits.
 */
export async function resolveCharacter(name, options = {}) {
  const { libraryDir, limit = 5 } = options
  const needle = String(name ?? '').trim().toLowerCase()
  const available = await listLibraries(libraryDir)
  if (!needle) return { library: ROSTER_LIBRARY, libraries: available, hits: [] }
  const entries = await readLibrary(libraryDir, ROSTER_LIBRARY)
  const scored = []
  for (const entry of entries) {
    const title = String(entry.title ?? '')
    const keys = String(entry.keys ?? '')
    const body = String(entry.content ?? '')
    const lower = `${title} ${keys} ${body}`.toLowerCase()
    if (!lower.includes(needle)) continue
    const titleLower = title.toLowerCase()
    let rank = 10
    if (keys.toLowerCase().includes(needle)) rank = 100
    if (titleLower.includes(needle)) rank = 200
    if (titleLower === needle) rank = 300
    scored.push({ rank, entry })
  }
  scored.sort((a, b) => b.rank - a.rank || (a.entry.uid ?? 0) - (b.entry.uid ?? 0))
  let note = ''
  if (scored.length === 0) {
    const wanted = [...new Set([...needle].filter((character) => /[\u4e00-\u9fff\w]/.test(character)))]
    const near = entries
      .map((entry) => {
        const text = `${entry.title ?? ''} ${entry.keys ?? ''}`.toLowerCase()
        const overlap = wanted.filter((character) => text.includes(character)).length
        return { entry, overlap }
      })
      .filter((row) => row.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || (a.entry.uid ?? 0) - (b.entry.uid ?? 0))
      .slice(0, 3)
    if (near.length > 0) {
      note = `名册里的相近条目：${near.map((row) => `${row.entry.title ?? ''}${row.entry.keys ? ` ⟨${row.entry.keys}⟩` : ''}`).join('　')}`
    }
  }
  return {
    library: ROSTER_LIBRARY,
    libraries: available,
    note,
    total: scored.length,
    hits: scored.slice(0, Math.max(1, Math.floor(optionalNumber(limit) ?? 5))).map(({ entry }) => {
      const content = String(entry.content ?? '')
      return {
        library: ROSTER_LIBRARY,
        uid: entry.uid ?? null,
        title: entry.title ?? '',
        keys: entry.keys ?? '',
        chars: content.length,
        content
      }
    })
  }
}

/**
 * Extract one or more `{ library, rows }` projections from a parsed JSON document.
 *
 * Supports:
 *   - nai-dbgen tag envelope (`kind: 'tag'` with `libraries[]` + `entries[]`)
 *   - nai-dbgen / plugin character envelope (`kind: 'character'` / `nai-imagegen.characters`)
 *   - SillyTavern world-book JSON (`entries: { "0": { uid, comment, key, content } }`)
 *
 * @param parsed - the parsed JSON document.
 * @param fileName - basename of the source file (used for world-book library mapping).
 * @returns array of `{ library, rows }` (empty if the document is not a recognised library).
 */
export function extractLibraryProjections(parsed, fileName = '') {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return []

  // 1. nai-dbgen tag envelope: `{ kind: "tag", libraries: [...], entries: [...] }`
  if (parsed.kind === 'tag' && Array.isArray(parsed.libraries) && Array.isArray(parsed.entries)) {
    const libInfo = new Map()
    for (const lib of parsed.libraries) {
      if (!lib || typeof lib !== 'object') continue
      const id = String(lib.id ?? '').trim()
      if (!id) continue
      const rawName = String(lib.name ?? id).trim()
      const canonical = canonicalLibraryOf(rawName) || canonicalLibraryOf(id) || safeLibraryName(rawName) || '标签库'
      libInfo.set(id, { canonical, rawName })
    }
    const grouped = new Map()
    parsed.entries.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') return
      const content = String(entry.value ?? '').trim()
      if (!content) return
      const info = libInfo.get(String(entry.libraryId ?? '').trim()) ?? {
        canonical: canonicalLibraryOf(fileName) || '标签库',
        rawName: ''
      }
      if (!grouped.has(info.canonical)) grouped.set(info.canonical, [])
      const keyStr = String(entry.key ?? '').trim()
      const parts = keyStr.split(/[·：]/).map((p) => p.trim()).filter(Boolean)
      const title = keyStr || `#${index + 1}`
      const keys = [...new Set([info.rawName, ...parts].filter(Boolean))].join(',')
      const uidMatch = /uid(\d+)/i.exec(String(entry.id ?? ''))
      grouped.get(info.canonical).push({
        uid: uidMatch ? Number(uidMatch[1]) : index + 1,
        title,
        keys,
        content
      })
    })
    return [...grouped.entries()].map(([library, rows]) => ({ library, rows }))
  }

  // 2. Character library envelope: `{ kind: "character", groups: [...], characters: [...] }`
  if (
    (parsed.kind === 'character' || parsed.kind === 'nai-imagegen.characters') &&
    Array.isArray(parsed.characters)
  ) {
    const groupNames = new Map()
    for (const group of Array.isArray(parsed.groups) ? parsed.groups : []) {
      if (group && typeof group === 'object' && group.id) {
        groupNames.set(String(group.id), String(group.name ?? '').trim())
      }
    }
    const rows = []
    parsed.characters.forEach((char, index) => {
      if (!char || typeof char !== 'object') return
      const name = String(char.name ?? '').trim()
      const fixed = String(char.fixedFeatures ?? '').trim()
      const vars = Array.isArray(char.variableFeatures)
        ? char.variableFeatures
            .filter((v) => v && typeof v === 'object' && String(v.prompt ?? '').trim() !== '')
            .map((v) => `- ${String(v.name ?? '服饰').trim()}：${String(v.prompt ?? '').trim()}`)
        : []
      if (!name && !fixed && vars.length === 0) return
      const groupName = groupNames.get(String(char.groupId ?? '')) ?? ''
      const kwList = Array.isArray(char.keywords)
        ? char.keywords.map((k) => String(k).trim()).filter(Boolean)
        : []
      const keys = [...new Set([groupName, name, ...kwList].filter(Boolean))].join(',')
      const lines = [`- ${name || `#${index + 1}`}:${fixed}`]
      if (vars.length > 0) lines.push('主要服饰：', ...vars)
      const uidMatch = /uid(\d+)/i.exec(String(char.id ?? ''))
      rows.push({
        uid: uidMatch ? Number(uidMatch[1]) : index + 1,
        title: groupName ? `${name}（${groupName}）` : name || `#${index + 1}`,
        keys,
        content: lines.join('\n')
      })
    })
    return rows.length > 0 ? [{ library: ROSTER_LIBRARY, rows }] : []
  }

  // 3. SillyTavern world-book JSON: `{ entries: { "0": { uid, comment, key, content } } }`
  const entries = parsed.entries
  if (entries !== null && typeof entries === 'object' && !Array.isArray(entries)) {
    const library = canonicalLibraryOf(fileName)
    if (library === null) return []
    const rows = Object.values(entries)
      .filter((entry) => entry !== null && typeof entry === 'object')
      .sort((a, b) => (Number(a.uid) || 0) - (Number(b.uid) || 0))
      .map((entry) => ({
        uid: Number(entry.uid) || 0,
        title: String(entry.comment ?? ''),
        keys: Array.isArray(entry.key) ? entry.key.join(',') : String(entry.key ?? ''),
        content: String(entry.content ?? '')
      }))
    return rows.length > 0 ? [{ library, rows }] : []
  }

  return []
}

/** Write extracted projections to `<libraryDir>/<library>.jsonl`. */
async function writeProjections(libraryDir, projections, sourceName) {
  await mkdir(libraryDir, { recursive: true })
  const written = []
  for (const { library, rows } of projections) {
    const lines = rows.map((entry) =>
      JSON.stringify({
        lib: library,
        uid: Number(entry.uid) || 0,
        title: String(entry.title ?? ''),
        keys: String(entry.keys ?? ''),
        content: String(entry.content ?? '')
      })
    )
    const target = join(libraryDir, `${library}.jsonl`)
    await atomicWriteFile(target, `${lines.join('\n')}\n`)
    libraryCache.delete(target)
    written.push({ library, source: sourceName, entries: rows.length })
  }
  return written
}

/**
 * Directly index one parsed tag/character/world-book JSON document into `libraryDir`.
 * @param parsed - the parsed JSON document.
 * @param options - `{ libraryDir, sourceName? }`.
 * @returns `{ written }`.
 */
export async function indexLibraryPayload(parsed, options = {}) {
  const { libraryDir, sourceName = 'import.json' } = options
  const projections = extractLibraryProjections(parsed, basename(String(sourceName)))
  if (projections.length === 0) return { written: [] }
  const written = await writeProjections(libraryDir, projections, basename(String(sourceName)))
  return { written }
}

/**
 * Rebuild every JSONL projection from the source directory.
 *
 * Recognises SillyTavern world books (`附体*.json` or named library books),
 * `kind: "tag"` bundles (`标签库.json`), and `kind: "character"` bundles (`角色库.json`).
 * When several files map to the same library the largest entry set wins.
 *
 * @param options - source directory and target directory.
 * @returns one row per library written.
 */
export async function rebuildIndex(options = {}) {
  const { sourceDir, libraryDir } = options
  await mkdir(libraryDir, { recursive: true })

  const names = await readdir(sourceDir).catch(() => [])
  const best = new Map()
  const skipped = []

  // Avoid reading gigantic non-library JSON archives (e.g. 200MB artist JSON arrays in Downloads).
  const MAX_BOOK_JSON_BYTES = 32 * 1024 * 1024

  for (const name of names) {
    if (!name.toLowerCase().endsWith('.json')) continue
    const fullPath = join(sourceDir, name)
    let fileSize = 0
    try {
      fileSize = (await stat(fullPath)).size
    } catch {
      continue
    }
    if (fileSize === 0 || fileSize > MAX_BOOK_JSON_BYTES) continue
    // All recognised reference library formats are JSON objects (`{...}`), never top-level arrays.
    try {
      const fh = await open(fullPath, 'r')
      const head = Buffer.alloc(64)
      const { bytesRead } = await fh.read(head, 0, head.length, 0)
      await fh.close()
      const firstChar = head.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '').trimStart()[0]
      if (firstChar !== '{') continue
    } catch {
      continue
    }
    let parsed
    try {
      const text = (await readFile(fullPath, 'utf8')).replace(/^\uFEFF/, '')
      parsed = JSON.parse(text)
    } catch (error) {
      if (name.includes('附体') || canonicalLibraryOf(name) !== null) {
        skipped.push({ file: name, reason: `unreadable: ${error?.message ?? error}` })
      }
      continue
    }
    const projections = extractLibraryProjections(parsed, name)
    if (projections.length === 0) {
      if (name.includes('附体')) {
        skipped.push({ file: name, reason: 'no recognised library entries' })
      }
      continue
    }
    for (const { library, rows } of projections) {
      const previous = best.get(library)
      if (previous === undefined || rows.length > previous.rows.length) {
        best.set(library, { file: name, rows })
      }
    }
  }

  const written = []
  for (const [library, { file, rows }] of best) {
    const out = await writeProjections(libraryDir, [{ library, rows }], file)
    written.push(...out)
  }
  return { written, skipped }
}
