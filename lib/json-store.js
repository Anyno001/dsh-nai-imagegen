/**
 * dsh-nai-imagegen — serialized, atomic JSON & file persistence helpers.
 *
 * Centralises the four invariants that every persistent store in this plugin
 * needs:
 *
 *   1. **Unique temp files**: writing to `<file>.<pid>.<uuid>.tmp` and
 *      renaming avoids races when two writes overlap on Windows.
 *   2. **Per-path write serialization**: mutating read-modify-write flows run
 *      one at a time per file path so concurrent callers cannot drop updates.
 *   3. **Corruption preservation**: `ENOENT` means "not yet created", while a
 *      corrupt JSON file is backed up to `<file>.corrupt.<timestamp>` before
 *      falling back to defaults, rather than letting the next save silently
 *      destroy the user's data.
 *   4. **Optional `mtime` caching & file modes**: callers can cache parsed
 *      documents invalidated by `mtimeMs:size`, and secrets (`config.json`)
 *      can request `mode: 0o600`.
 */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Per-file-path promise queues so concurrent writes serialize cleanly. */
const writeQueues = new Map()

/**
 * Run `fn` exclusively for `key` (typically an absolute file path).
 *
 * Errors reject only the caller's promise and never poison subsequent work in
 * the queue.
 *
 * @template T
 * @param key - lock key (file path).
 * @param fn - async critical section.
 * @returns result of `fn`.
 */
export function withFileLock(key, fn) {
  const prior = writeQueues.get(key) ?? Promise.resolve()
  const next = prior.then(fn, fn)
  const tail = next.then(
    () => {
      if (writeQueues.get(key) === tail) writeQueues.delete(key)
    },
    () => {
      if (writeQueues.get(key) === tail) writeQueues.delete(key)
    }
  )
  writeQueues.set(key, tail)
  return next
}

/**
 * Write `content` to `filePath` via a unique sibling temp file and atomic
 * `rename`. Cleans up the temp file on failure.
 *
 * @param filePath - destination path.
 * @param content - string or Buffer to write.
 * @param options - `{ encoding?, mode? }`.
 */
export async function atomicWriteFile(filePath, content, options = {}) {
  await mkdir(dirname(filePath), { recursive: true })
  const temp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  const writeOpts = {}
  if (typeof content === 'string') writeOpts.encoding = options.encoding ?? 'utf8'
  if (options.mode !== undefined) writeOpts.mode = options.mode
  try {
    await writeFile(temp, content, writeOpts)
    await rename(temp, filePath)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Return a compact file revision stamp (`"<mtimeMs>:<size>"`) or `null` when
 * the file does not exist.
 *
 * @param filePath - target path.
 * @returns stamp string or `null`.
 */
export async function fileRevision(filePath) {
  try {
    const info = await stat(filePath)
    return `${info.mtimeMs}:${info.size}`
  } catch {
    return null
  }
}

/**
 * Read and parse a UTF-8 JSON file (tolerating a leading UTF-8 BOM).
 *
 * - Missing file (`ENOENT`) returns `{ exists: false, data: null, corrupt: false }`.
 * - Corrupt JSON (or unreadable non-ENOENT error) optionally copies the damaged
 *   file aside (`<filePath>.corrupt.<ts>`) so a subsequent save never wipes out
 *   a recoverable file, and returns `{ exists: true, data: null, corrupt: true, error }`.
 *
 * @param filePath - path to read.
 * @param options - `{ backupCorrupt?: boolean }`.
 */
export async function readJsonSafe(filePath, options = {}) {
  let raw
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, data: null, corrupt: false }
    return { exists: true, data: null, corrupt: false, error }
  }
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return { exists: true, data, corrupt: false }
  } catch (error) {
    if (options.backupCorrupt !== false) {
      const backup = `${filePath}.corrupt.${Date.now()}`
      await copyFile(filePath, backup).catch(() => {})
    }
    return { exists: true, data: null, corrupt: true, error }
  }
}

/**
 * Extract balanced JSON object/array candidates from model output (fenced blocks
 * first, then string-aware brace scanning across every top-level `{` / `[`).
 *
 * Shared across `lib/llm.js`, `lib/writer.js`, `lib/character-edit.js` and
 * `lib/comic.js` so NovelAI emphasis braces like `{1girl}` in commentary never
 * break JSON extraction.
 *
 * @param text - raw reply text.
 * @returns parsed JSON values in priority order.
 */
export function extractJsonValues(text) {
  const source = String(text ?? '')
  const out = []
  const seen = new Set()

  const tryPush = (candidate) => {
    const trimmed = candidate.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    try {
      out.push(JSON.parse(trimmed))
    } catch {
      // Not valid JSON; continue scanning.
    }
  }

  // 1. All fenced code blocks (preferring ```json).
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi
  let match
  while ((match = fenceRe.exec(source)) !== null) {
    tryPush(match[1])
  }

  // 2. Whole text trimmed.
  tryPush(source)

  // 3. String-aware balanced brace/bracket scanning from every opening token.
  for (let i = 0; i < source.length; i += 1) {
    const opener = source[i]
    if (opener !== '{' && opener !== '[') continue
    const closer = opener === '{' ? '}' : ']'
    let depth = 0
    let inString = false
    let escaped = false
    for (let j = i; j < source.length; j += 1) {
      const ch = source[j]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === opener) depth += 1
      else if (ch === closer) {
        depth -= 1
        if (depth === 0) {
          tryPush(source.slice(i, j + 1))
          break
        }
      }
    }
  }
  return out
}
