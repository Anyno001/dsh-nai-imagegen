/**
 * dsh-nai-imagegen — artist-string archive.
 *
 * The archive this reads is a 217 MB JSON array: 960 records, each carrying a
 * name, a sequence number, a positive and a negative prompt, and a
 * `referenceImage` data URL holding a base64 PNG. Roughly 226 KB per record,
 * almost all of it image.
 *
 * Two consequences shape everything below:
 *
 *   1. It must never be held in memory whole. `JSON.parse` on a 222M-character
 *      string costs about a gigabyte, which is not something a plugin inside the
 *      harness should do to its host.
 *   2. The images must not be duplicated onto disk either. 960 decodes would be
 *      ~150 MB of copies of data that already exists.
 *
 * So this module streams the file at the **byte** level, carving out one record
 * at a time by brace depth, parsing only that ~226 KB record, keeping the four
 * short fields, and recording the *byte range* of the base64 payload. Images are
 * then read back from the original file on demand.
 *
 * Scanning bytes rather than characters is deliberate and correct here: every
 * structural character this cares about is ASCII, and every UTF-8 continuation
 * byte is >= 0x80, so multibyte text cannot be mistaken for structure — and byte
 * offsets are exactly what `fs.read` wants afterwards.
 *
 * Zero external dependencies.
 */
import { existsSync } from 'node:fs'
import { mkdir, open, readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { atomicWriteFile, fileRevision, withFileLock } from './json-store.js'
import { optionalNumber } from './num.js'

/** Maximum base64 image payload size read out of an archive (32 MB). */
const MAX_IMAGE_BASE64_BYTES = 32 * 1024 * 1024
/** Cached archive indexes keyed by path -> { stamp, index }. */
const indexCache = new Map()

/** Read window; large enough that records rarely straddle more than two. */
const CHUNK_BYTES = 8 * 1024 * 1024
/** The data-URL prefix a reference image always carries. */
const DATA_URL_PREFIX = 'data:image/'
/** Marks the start of the base64 payload inside a data URL. */
const BASE64_MARKER = ';base64,'

/** Structural ASCII bytes. */
const OPEN_BRACE = 0x7b
const CLOSE_BRACE = 0x7d
const OPEN_BRACKET = 0x5b
const CLOSE_BRACKET = 0x5d
const QUOTE = 0x22
const BACKSLASH = 0x5c

/**
 * Carve the top-level array of records out of an archive, one at a time.
 *
 * Each record's raw text is handed to `onRecord` together with its byte offset
 * in the file, which is what lets the caller turn a match inside the text into
 * an absolute file position.
 *
 * @param options - source path and the per-record callback.
 * @returns how many records were seen.
 */
export async function scanArchive({ sourceFile, onRecord, chunkBytes = CHUNK_BYTES }) {
  const handle = await open(sourceFile, 'r')
  try {
    // Peek at the start of the file (skipping optional UTF-8 BOM + whitespace) to
    // support both bare JSON arrays (`[...]`, record depth 2) and wrapped objects
    // (`{ "artists": [...] }`, record depth 3).
    const probe = Buffer.alloc(128)
    const { bytesRead: probeLen } = await handle.read(probe, 0, probe.length, 0)
    const head = probe.subarray(0, probeLen).toString('utf8').replace(/^\uFEFF/, '').trimStart()
    const recordDepth = head.startsWith('{') ? 3 : 2
    const carryDepth = recordDepth - 1

    const buffer = Buffer.alloc(chunkBytes)
    let carry = Buffer.alloc(0)
    let carryOffset = 0
    let depth = 0
    let inString = false
    let escaped = false
    let recordStart = -1
    let count = 0
    let position = 0

    for (;;) {
      const read = await handle.read(buffer, 0, chunkBytes, position)
      if (read.bytesRead === 0) break
      const fresh = buffer.subarray(0, read.bytesRead)
      const combined = carry.length > 0 ? Buffer.concat([carry, fresh]) : fresh
      const base = carry.length > 0 ? carryOffset : position

      if (carry.length > 0) {
        // A carry always begins exactly at a record's opening brace, so the scan
        // restarts from "inside the array". Resetting is what makes this
        // correct: without it the carried text is counted into `depth` a second
        // time, depth runs away, `depth === recordDepth` stops matching, and every
        // record after the first chunk boundary is silently dropped.
        depth = carryDepth
        inString = false
        escaped = false
        recordStart = -1
      }

      for (let i = 0; i < combined.length; i += 1) {
        const byte = combined[i]
        if (inString) {
          if (escaped) escaped = false
          else if (byte === BACKSLASH) escaped = true
          else if (byte === QUOTE) inString = false
          continue
        }
        if (byte === QUOTE) {
          inString = true
          continue
        }
        if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
          depth += 1
          if (byte === OPEN_BRACE && depth === recordDepth) recordStart = base + i
          continue
        }
        if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
          if (byte === CLOSE_BRACE && depth === recordDepth && recordStart >= 0) {
            const start = recordStart - base
            if (start >= 0) {
              onRecord(combined.subarray(start, i + 1).toString('utf8'), recordStart)
              count += 1
            }
            recordStart = -1
          }
          depth -= 1
        }
      }

      // Carry the in-flight record into the next window; when nothing is in
      // flight there is nothing to carry.
      //
      // The copy matters: `combined` is a view into `buffer`, and `buffer` is
      // reused by the next `handle.read`, so a borrowed view would be silently
      // overwritten — which is how an earlier version lost every record past the
      // first chunk boundary.
      const keepFrom = recordStart >= 0 ? recordStart - base : combined.length
      const keep = Math.max(0, keepFrom)
      carry = Buffer.from(combined.subarray(keep))
      carryOffset = base + keep
      position += read.bytesRead
    }
    return count
  } finally {
    await handle.close()
  }
}

/**
 * Locate the byte range of a record's base64 image payload.
 *
 * @param recordText - the record's raw JSON text.
 * @param recordOffset - the record's absolute offset in the file.
 * @returns the payload range, or `null` when the record has no image.
 */
export function locateImage(recordText, recordOffset) {
  const marker = recordText.indexOf(DATA_URL_PREFIX)
  if (marker < 0) return null
  const payload = recordText.indexOf(BASE64_MARKER, marker)
  if (payload < 0) return null
  const start = payload + BASE64_MARKER.length
  const end = recordText.indexOf('"', start)
  if (end < 0 || end <= start) return null
  // `recordText` came from a UTF-8 decode, so character indices can drift from
  // byte offsets for records containing multibyte text. Realign by measuring the
  // prefix that precedes the payload. Base64 is ASCII, so its character count
  // equals its byte count.
  const prefixBytes = Buffer.byteLength(recordText.slice(0, start), 'utf8')
  const mime = /^data:(image\/[a-z0-9+.-]+);/i.exec(recordText.slice(marker, start))?.[1] ?? 'image/png'
  return {
    start: recordOffset + prefixBytes,
    length: end - start,
    mime
  }
}

/**
 * Locate the base64 payload of one named data-URL field.
 *
 * `locateImage` takes the first data URL in a record, which in these archives is
 * `referenceImage` (about 2 MB). The same records also carry a `thumbnail`
 * (about 36 KB), and a picker grid wants that one, so this finds a field by key.
 *
 * @param recordText - the record's raw JSON text.
 * @param recordOffset - the record's absolute offset in the file.
 * @param field - the JSON key, e.g. `thumbnail`.
 * @returns the payload range, or `null` when the field is absent or not a data URL.
 */
export function locateField(recordText, recordOffset, field) {
  const key = `"${field}"`
  let from = 0
  for (;;) {
    const at = recordText.indexOf(key, from)
    if (at < 0) return null
    const after = at + key.length
    const head = /^\s*:\s*"/.exec(recordText.slice(after, after + 64))
    if (head !== null) {
      const valueStart = after + head[0].length
      if (recordText.startsWith(DATA_URL_PREFIX, valueStart)) {
        return locateImage(recordText.slice(valueStart), recordOffset + Buffer.byteLength(recordText.slice(0, valueStart), 'utf8'))
      }
    }
    from = after
  }
}

/**
 * The display group of an archive: its file name without the extension.
 * @param file - the archive path.
 * @returns the group label.
 */
function groupOf(file) {
  return basename(String(file)).replace(/\.json$/i, '')
}

/** Normalize prompt text so minor comma/newline/case differences still deduplicate. */
export function normalizePromptKey(pos = '', suf = '', neg = '') {
  const norm = (s) =>
    String(s ?? '')
      .toLowerCase()
      .replace(/，/g, ',')
      .replace(/\s+/g, ' ')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .join(',')
  return `${norm(pos)}\u0000${norm(suf)}\u0000${norm(neg)}`
}

/** Normalize artist display name (ignoring whitespace & full/half-width brackets) for overwrite matching. */
export function normalizeNameKey(name = '') {
  return String(name ?? '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const STYLE_TAG_RULES = [
  { tag: '厚涂', re: /impasto|painterly|厚涂/i },
  { tag: '平涂/赛璐璐', re: /flat[\s_]*color|cel[\s_]*(?:rendering|shading)|平涂|赛璐璐/i },
  { tag: '水彩/淡彩', re: /watercolor|pastel|淡彩|水彩|薄涂/i },
  { tag: '3D/写实', re: /\b3d\b|blender|photorealistic|realistic|koikatsu|写实|二渲三/i },
  { tag: '线稿/漫画', re: /\blineart\b|monochrome|\bmanga\b|sketch|oekaki|漫画|草绘|粗线|描边/i },
  { tag: '像素', re: /pixel[\s_]*art|dithering|像素/i },
  { tag: '古风/国风', re: /hanfu|chinese[\s_]*clothes|古风|国风|水墨/i },
  { tag: '电影光影', re: /cinematic[\s_]*lighting|dramatic[\s_]*light|volumetric|path[\s_]*tracing|ray[\s_]*tracing|电影|光影/i },
  { tag: '绚彩华丽', re: /vibrant[\s_]*colors|ultra[\s_]*complexity|绚彩|高饱和|华丽/i },
  { tag: '萌系可爱', re: /\bmoe\b|kawaii|chibi|可爱|萝莉|萌/i }
]

/** Deterministically extract up to 4 high-signal visual style tags from name + prompt. */
export function extractStyleTags(name = '', positivePrompt = '') {
  const text = `${name} ${positivePrompt}`
  const out = []
  for (const rule of STYLE_TAG_RULES) {
    if (rule.re.test(text)) {
      out.push(rule.tag)
      if (out.length >= 4) break
    }
  }
  return out
}

/** Extract up to 3 leading `artist:xxx` credits for coverless poster typography. */
export function extractTopArtists(positivePrompt = '') {
  const found = []
  const seen = new Set()
  const re = /\bartist\s*:\s*([a-z0-9_ ()-]+?)(?=\s*(?:,|::|\}|\]|\)|$))/gi
  let m
  while ((m = re.exec(String(positivePrompt ?? ''))) !== null) {
    const clean = m[1].replace(/[_\\]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!clean || clean === 'collaboration') continue
    const lower = clean.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    found.push(clean)
    if (found.length >= 3) break
  }
  return found
}

/**
 * Which archive file holds an entry's image bytes.
 *
 * An index built from several archives records the file on every entry. An
 * older single-archive index does not, and then the configured override (for an
 * archive that has moved) or the index's own `sourceFile` applies.
 *
 * @param index - the loaded index.
 * @param entry - one entry of it.
 * @param override - the configured `artistSource`, possibly empty.
 * @returns the archive path.
 */
export function artistSourceOf(index, entry, override = '') {
  if (typeof entry?.source === 'string' && entry.source !== '') return entry.source
  return override || index?.sourceFile || ''
}

/**
 * Build the artist index from one or more archives.
 *
 * Archives are indexed in the order given and keep that order; within one
 * archive entries follow their `sequence`. Collections are often re-shipped
 * with renamed copies of the same style, so an entry whose positive and
 * negative prompts both match one already indexed is dropped, and the archive
 * given first keeps its name for it.
 *
 * @param options - `sourceFile` or `sourceFiles`, and where to write the index.
 * @returns a summary of what was indexed.
 */
export async function buildIndex({ sourceFile, sourceFiles, indexPath, chunkBytes, overwriteDuplicates = false }) {
  const files = (Array.isArray(sourceFiles) && sourceFiles.length > 0 ? sourceFiles : [sourceFile]).filter(
    (file) => typeof file === 'string' && file !== ''
  )
  if (files.length === 0) throw new Error('no archive given')
  const entries = []
  const skipped = []
  const sources = []
  const promptPosMap = new Map() // normalizedPromptKey -> index in `entries`
  const namePosMap = new Map() // normalizedNameKey -> index in `entries`
  let duplicates = 0
  let overwritten = 0
  for (const file of files) {
    const group = groupOf(file)
    const own = []
    const seenInFile = new Set()
    await scanArchive({
      sourceFile: file,
      chunkBytes,
      onRecord: (text, offset) => {
        let record
        try {
          record = JSON.parse(text)
        } catch (error) {
          skipped.push({ file, offset, reason: `unparseable record: ${error.message}` })
          return
        }
        const positivePrompt =
          typeof record.positivePrompt === 'string'
            ? record.positivePrompt
            : typeof record.positive === 'string'
              ? record.positive
              : typeof record.prompt === 'string'
                ? record.prompt
                : ''
        const negativePrompt =
          typeof record.negativePrompt === 'string'
            ? record.negativePrompt
            : typeof record.negative === 'string'
              ? record.negative
              : typeof record.uc === 'string'
                ? record.uc
                : ''
        const positiveSuffix =
          typeof record.positiveSuffix === 'string'
            ? record.positiveSuffix
            : typeof record.suffixPrompt === 'string'
              ? record.suffixPrompt
              : typeof record.suffix === 'string'
                ? record.suffix
                : ''
        const pKey = normalizePromptKey(positivePrompt, positiveSuffix, negativePrompt)
        if (positivePrompt.trim() !== '' && seenInFile.has(pKey)) {
          duplicates += 1
          return
        }
        seenInFile.add(pKey)
        const image = locateField(text, offset, 'referenceImage') ?? locateField(text, offset, 'image') ?? locateImage(text, offset)
        const thumb = locateField(text, offset, 'thumbnail')
        const seq = optionalNumber(record.sequence ?? record.order)
        const rawName = typeof record.name === 'string' ? record.name : typeof record.title === 'string' ? record.title : ''
        own.push({
          name: rawName !== '' ? rawName : `#${own.length + 1}`,
          sequence: seq !== null ? seq : own.length,
          positivePrompt,
          positiveSuffix,
          negativePrompt,
          chamiPositivePrompt: typeof record.chamipositivePrompt === 'string' ? record.chamipositivePrompt : '',
          chamiNegativePrompt: typeof record.chaminegativePrompt === 'string' ? record.chaminegativePrompt : '',
          group,
          source: file,
          image: image === null ? null : { start: image.start, length: image.length, mime: image.mime },
          thumb: thumb === null ? null : { start: thumb.start, length: thumb.length, mime: thumb.mime }
        })
      }
    })
    // Array#sort is stable, so equal sequences keep their order in the file.
    own.sort((a, b) => a.sequence - b.sequence)
    let keptCount = 0
    for (const item of own) {
      const pKey = item.positivePrompt.trim() !== '' ? normalizePromptKey(item.positivePrompt, item.positiveSuffix, item.negativePrompt) : ''
      const nKey = !/^#\d+$/.test(item.name) ? normalizeNameKey(item.name) : ''
      const matchAt =
        (pKey && promptPosMap.has(pKey) ? promptPosMap.get(pKey) : undefined) ??
        (overwriteDuplicates && nKey && namePosMap.has(nKey) ? namePosMap.get(nKey) : undefined)

      if (matchAt !== undefined) {
        if (overwriteDuplicates) {
          const prev = entries[matchAt]
          entries[matchAt] = {
            ...item,
            // Preserve an existing reference image if the newly imported version omitted one.
            image: item.image ?? prev.image,
            thumb: item.thumb ?? prev.thumb,
            source: item.image ? item.source : (prev.image ? prev.source : item.source)
          }
          if (pKey) promptPosMap.set(pKey, matchAt)
          if (nKey) namePosMap.set(nKey, matchAt)
          overwritten += 1
        } else {
          duplicates += 1
        }
        continue
      }
      const at = entries.length
      entries.push(item)
      if (pKey) promptPosMap.set(pKey, at)
      if (nKey) namePosMap.set(nKey, at)
      keptCount += 1
    }
    sources.push({ file, group, count: keptCount })
  }

  const index = {
    version: 2,
    sourceFile: files[0],
    sources,
    builtAt: new Date().toISOString(),
    entries: entries.map((entry, position) => ({ ...entry, id: position }))
  }
  await atomicWriteFile(indexPath, `${JSON.stringify(index, null, 2)}\n`)
  indexCache.delete(indexPath)
  return {
    count: index.entries.length,
    withImages: index.entries.filter((entry) => entry.image !== null).length,
    withThumbs: index.entries.filter((entry) => entry.thumb !== null).length,
    duplicates,
    overwritten,
    sources,
    skipped
  }
}

/**
 * Read the index.
 * @param indexPath - the index path.
 * @returns the parsed index, or `null`.
 */
export async function loadIndex(indexPath) {
  if (!indexPath) return null
  const stamp = await fileRevision(indexPath)
  if (stamp === null) {
    indexCache.delete(indexPath)
    return null
  }
  const cached = indexCache.get(indexPath)
  if (cached !== undefined && cached.stamp === stamp) return cached.index
  try {
    const parsed = JSON.parse((await readFile(indexPath, 'utf8')).replace(/^\uFEFF/, ''))
    if (!Array.isArray(parsed?.entries)) return null
    indexCache.set(indexPath, { stamp, index: parsed })
    return parsed
  } catch {
    return null
  }
}

/**
 * Search the index by name or prompt text.
 *
 * @param index - the loaded index.
 * @param query - the search text; empty returns everything in order.
 * @param limit - maximum results.
 * @param group - optional archive group to restrict to.
 * @returns matching entries without their prompt bodies, for list rendering.
 */
export function searchArtists(index, query, limit = 60, group = '', folder = '', extra = {}) {
  const needle = String(query ?? '').trim().toLowerCase()
  const styleTag = String(extra?.styleTag ?? '').trim()
  const favoriteOnly = extra?.favoriteOnly === true
  const rows = []
  for (const entry of index?.entries ?? []) {
    if (group && entry.group !== group) continue
    if (favoriteOnly && entry.favorite !== true) continue
    if (folder === '__favorites__' && !entry.folderId && entry.favorite !== true) continue
    if (folder === '__unfiled__' && entry.folderId) continue
    if (folder && folder !== '__unfiled__' && folder !== '__favorites__' && entry.folderId !== folder) continue
    const tags = Array.isArray(entry.styleTags) ? entry.styleTags : extractStyleTags(entry.name, entry.positivePrompt)
    if (styleTag && !tags.includes(styleTag)) continue
    if (needle !== '' && !`${entry.name} ${entry.positivePrompt} ${entry.positiveSuffix ?? ''} ${tags.join(' ')}`.toLowerCase().includes(needle)) continue
    const hasCover = entry.hasCover === true
    const topArtists = Array.isArray(entry.topArtists) ? entry.topArtists : extractTopArtists(entry.positivePrompt)
    rows.push({
      id: entry.id,
      name: entry.name,
      sequence: entry.sequence,
      group: entry.group ?? '',
      folderId: entry.folderId ?? '',
      folderName: entry.folderName ?? '',
      favorite: entry.favorite === true,
      styleTags: tags,
      topArtists,
      snippet: String(entry.positivePrompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 96),
      hasImage: (entry.image !== null && entry.image !== undefined) || hasCover,
      hasThumb: Boolean(entry.thumb) || hasCover,
      edited: entry.edited === true,
      user: entry.user === true,
      coverVersion: hasCover ? String(entry.coverVersion ?? '') : '',
      promptChars: entry.positivePrompt.length + String(entry.positiveSuffix ?? '').length
    })
    if (rows.length >= limit) break
  }
  return rows
}

/**
 * Read one reference image out of the archive.
 *
 * @param options - the source file and the entry's image range.
 * @returns the decoded image, or `null` when the range is missing.
 */
export async function readArtistImage({ sourceFile, image }) {
  if (image === null || image === undefined) return null
  const start = Number(image.start)
  const length = Number(image.length)
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(length) || length <= 0 || length > MAX_IMAGE_BASE64_BYTES) {
    return null
  }
  const handle = await open(sourceFile, 'r')
  try {
    const buffer = Buffer.alloc(length)
    let filled = 0
    while (filled < length) {
      const { bytesRead } = await handle.read(buffer, filled, length - filled, start + filled)
      if (bytesRead === 0) return null
      filled += bytesRead
    }
    return Buffer.from(buffer.toString('ascii'), 'base64')
  } finally {
    await handle.close()
  }
}

/** Extract the array of artist records from a parsed JSON value (bare array or wrapped object). */
export function extractArtistRecords(parsed) {
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    for (const key of ['artists', 'entries', 'items', 'data']) {
      if (Array.isArray(parsed[key])) return parsed[key]
    }
  }
  return null
}

/** Whether a record looks like an artist-string item. */
export function isArtistRecord(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false
  return (
    typeof row.positivePrompt === 'string' ||
    typeof row.positive === 'string' ||
    typeof row.prompt === 'string' ||
    typeof row.negativePrompt === 'string' ||
    'referenceImage' in row
  )
}

/** Sanitize an uploaded filename into a safe `<group>.json` archive name. */
function safeArchiveFilename(name) {
  const stem = basename(String(name ?? '画师库.json'))
    .replace(/\.json$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
  return `${stem || '画师库'}.json`
}

/**
 * Import an artist-string archive JSON from the panel (or a local path),
 * preserving existing indexed archives unless replaced by the same group name.
 *
 * @param options - `{ payload?, rawText?, filePath?, filename?, indexPath, archivesDir?, replace?: boolean }`.
 * @returns `{ ok, group, added, count, duplicates, withImages, sources, skipped }`.
 */
export async function importArtistArchive({
  payload,
  rawText,
  filePath,
  filename = '画师库.json',
  indexPath,
  archivesDir,
  replace = false
}) {
  if (!indexPath) throw Object.assign(new Error('artistIndex path is required'), { status: 400 })
  return withFileLock(indexPath, async () => {
    let targetFile = ''
    if (typeof filePath === 'string' && filePath.trim() !== '') {
      const resolved = resolve(filePath.trim())
      if (!existsSync(resolved)) throw Object.assign(new Error(`找不到画师库文件：${resolved}`), { status: 404 })
      targetFile = resolved
    } else {
      let parsed = payload
      if (parsed === undefined && typeof rawText === 'string') {
        try {
          parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''))
        } catch (error) {
          throw Object.assign(new Error(`画师库文件不是有效的 JSON：${error.message}`), { status: 400 })
        }
      }
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed.replace(/^\uFEFF/, ''))
        } catch (error) {
          throw Object.assign(new Error(`画师库文件不是有效的 JSON：${error.message}`), { status: 400 })
        }
      }
      const rows = extractArtistRecords(parsed)
      if (!rows || rows.length === 0 || !rows.some(isArtistRecord)) {
        throw Object.assign(new Error('文件里没有有效的画师串条目（应为包含 positivePrompt 的数组）'), { status: 400 })
      }
      const dir = archivesDir || join(dirname(indexPath), 'archives')
      await mkdir(dir, { recursive: true })
      targetFile = join(dir, safeArchiveFilename(filename))
      const serialized = typeof rawText === 'string' && rawText.trim() !== '' ? rawText.replace(/^\uFEFF/, '') : `${JSON.stringify(rows, null, 2)}\n`
      await atomicWriteFile(targetFile, serialized)
    }

    const incomingGroup = groupOf(targetFile)
    const sourceFiles = []
    if (!replace) {
      const existing = await loadIndex(indexPath)
      const prevSources = Array.isArray(existing?.sources)
        ? existing.sources.map((s) => s?.file).filter((f) => typeof f === 'string' && f !== '')
        : existing?.sourceFile
          ? [existing.sourceFile]
          : []
      for (const prev of prevSources) {
        if (!existsSync(prev)) continue
        if (resolve(prev) === resolve(targetFile) || groupOf(prev) === incomingGroup) continue
        sourceFiles.push(prev)
      }
    }
    sourceFiles.push(targetFile)

    const summary = await buildIndex({ sourceFiles, indexPath, overwriteDuplicates: true })
    const mine = summary.sources.find((s) => resolve(s.file) === resolve(targetFile)) ?? { group: incomingGroup, count: summary.count }
    return {
      ok: true,
      group: mine.group,
      added: mine.count,
      ...summary
    }
  })
}
