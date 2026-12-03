/**
 * dsh-nai-imagegen — the artist strings the user saved, merged over the archive,
 * plus virtual folder organization.
 *
 * The archive index (lib/artists.js) is built from read-only files and rebuilt
 * wholesale by import-artists.mjs, so nothing the user saves from the workbench
 * may live in it. Instead one small document sits beside it:
 *
 *   STATE_DIR/artists/user.json
 *     { overrides: { [archiveId]: { name?, positivePrompt?, positiveSuffix?, negativePrompt?, cover?, updatedAt } },
 *       entries:   [{ id, name, positivePrompt, positiveSuffix, negativePrompt, cover?, createdAt, updatedAt }],
 *       folders:   [{ id, name, order, createdAt, updatedAt }],
 *       folderMap: { [artistId]: folderId },
 *       nextId }
 *   STATE_DIR/artists/covers/<id>.png
 *
 * `overrides` edits an archive entry in place (「保存到当前画师串」, 「替换画师串预览」)
 * without touching the archive; `entries` are strings the user created
 * (「新建画师串」); `folders` + `folderMap` organize any archive or user artist
 * into virtual folders without moving or mutating archive files.
 */
import { randomUUID } from 'node:crypto'
import { readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { STATE_DIR } from './config.js'
import { extractStyleTags, extractTopArtists, loadIndex, normalizeNameKey, normalizePromptKey } from './artists.js'
import { atomicWriteFile, fileRevision, readJsonSafe, withFileLock } from './json-store.js'
import { nonNegativeInt, optionalNumber } from './num.js'

/** Cached user-artists document keyed by file revision. */
let userCache = null
let userCacheStamp = null

/** The user document. */
export const USER_ARTISTS_FILE = join(STATE_DIR, 'artists', 'user.json')
/** Where cover PNGs are kept. */
export const COVERS_DIR = join(STATE_DIR, 'artists', 'covers')
/** First id of a user entry; archive ids are positions and stay below it. */
export const USER_ARTIST_BASE = 100000
/** The display group of user entries. */
export const USER_GROUP = '我的画师串'

/** The PNG signature, checked before a file is accepted as a cover. */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** @returns an ISO timestamp. */
const now = () => new Date().toISOString()

/** @returns the user document, normalised and cached by file revision. */
export async function readUserArtists() {
  const stamp = await fileRevision(USER_ARTISTS_FILE)
  if (userCache !== null && stamp === userCacheStamp) return structuredClone(userCache)
  const loaded = await readJsonSafe(USER_ARTISTS_FILE)
  const raw = loaded.data
  const overrides = {}
  for (const [key, row] of Object.entries(raw?.overrides ?? {})) {
    const id = nonNegativeInt(key)
    if (id === null || id >= USER_ARTIST_BASE || row === null || typeof row !== 'object') continue
    const kept = {}
    for (const field of ['name', 'positivePrompt', 'positiveSuffix', 'negativePrompt', 'cover', 'updatedAt']) {
      if (typeof row[field] === 'string') kept[field] = row[field]
    }
    overrides[String(id)] = kept
  }
  const entries = (Array.isArray(raw?.entries) ? raw.entries : [])
    .filter((row) => {
      if (row === null || typeof row !== 'object') return false
      const id = nonNegativeInt(row.id)
      return id !== null && id >= USER_ARTIST_BASE
    })
    .map((row) => ({
      id: nonNegativeInt(row.id),
      name: String(row.name ?? '').trim() || '未命名画师串',
      positivePrompt: String(row.positivePrompt ?? ''),
      positiveSuffix: String(row.positiveSuffix ?? ''),
      negativePrompt: String(row.negativePrompt ?? ''),
      ...(typeof row.cover === 'string' && row.cover !== '' ? { cover: row.cover } : {}),
      createdAt: String(row.createdAt || now()),
      updatedAt: String(row.updatedAt || now())
    }))
  const folders = (Array.isArray(raw?.folders) ? raw.folders : [])
    .filter((row) => row !== null && typeof row === 'object')
    .map((row, index) => ({
      id: String(row.id || randomUUID()).trim() || randomUUID(),
      name: String(row.name ?? '').trim() || '未命名收藏夹',
      builtin: String(row.id ?? '').trim() === 'af-default' || row.builtin === true,
      order: optionalNumber(row.order) ?? index,
      createdAt: String(row.createdAt || now()),
      updatedAt: String(row.updatedAt || now())
    }))
    .sort((a, b) => a.order - b.order)
  if (!folders.some((f) => f.id === 'af-default')) {
    folders.unshift({
      id: 'af-default',
      name: '默认收藏夹',
      builtin: true,
      order: -1,
      createdAt: now(),
      updatedAt: now()
    })
  }
  const folderIds = new Set(folders.map((f) => f.id))
  const deletedIds = [
    ...new Set(
      (Array.isArray(raw?.deletedIds) ? raw.deletedIds : [])
        .map(nonNegativeInt)
        .filter((n) => n !== null && n < USER_ARTIST_BASE)
    )
  ]
  const deletedSet = new Set(deletedIds)
  const folderMap = {}
  for (const [key, folderId] of Object.entries(raw?.folderMap ?? {})) {
    const id = nonNegativeInt(key)
    const fid = String(folderId ?? '').trim()
    if (id === null || deletedSet.has(id) || !folderIds.has(fid)) continue
    folderMap[String(id)] = fid
  }
  const rawFavs = [...new Set((Array.isArray(raw?.favorites) ? raw.favorites : []).map(nonNegativeInt).filter((n) => n !== null && !deletedSet.has(n)))]
  for (const favId of rawFavs) {
    if (!folderMap[String(favId)]) folderMap[String(favId)] = 'af-default'
  }
  const favorites = Object.keys(folderMap).map((k) => Number(k))
  const highest = entries.reduce((max, row) => Math.max(max, row.id + 1), USER_ARTIST_BASE)
  const rawNext = nonNegativeInt(raw?.nextId)
  const nextId = Math.max(highest, rawNext !== null ? rawNext : USER_ARTIST_BASE)
  const doc = { overrides, entries, folders, folderMap, favorites, deletedIds, nextId }
  userCache = doc
  userCacheStamp = stamp
  return structuredClone(doc)
}

/** @param doc - the user document to store (unique temp file + rename). */
async function writeUserArtists(doc) {
  await atomicWriteFile(USER_ARTISTS_FILE, `${JSON.stringify(doc, null, 2)}\n`)
  userCache = structuredClone(doc)
  userCacheStamp = await fileRevision(USER_ARTISTS_FILE)
}

/**
 * @param id - an artist id.
 * @returns the absolute path of its cover PNG (which may not exist).
 */
export function coverFileOf(id) {
  return join(COVERS_DIR, `${Number(id)}.png`)
}

/** @returns the cover file names present on disk. */
async function coverNames() {
  try {
    return new Set(await readdir(COVERS_DIR))
  } catch {
    return new Set()
  }
}

/**
 * The merged artist view: archive entries with the user's overrides applied
 * (marked `edited`), then the user's own entries (group 「我的画师串」, `user`),
 * with virtual `folderId` attached to every entry and folder counts computed.
 *
 * @param config - the loaded configuration (`artistIndex`).
 * @returns `{ index, sourceFile, sources, entries, byId, groups, folders, userCount }`.
 */
export async function loadArtists(config) {
  const index = await loadIndex(config.artistIndex)
  const user = await readUserArtists()
  const covers = await coverNames()
  const deletedSet = new Set(user.deletedIds ?? [])
  const folderNameById = new Map(user.folders.map((f) => [f.id, f.name]))
  const entries = []
  const folderCounts = new Map()
  const styleTagCounts = new Map()
  const groupCounts = new Map()
  let favoriteCount = 0

  const noteTags = (name, pos) => {
    const tags = extractStyleTags(name, pos)
    for (const tag of tags) styleTagCounts.set(tag, (styleTagCounts.get(tag) ?? 0) + 1)
    return tags
  }

  for (const [position, entry] of (index?.entries ?? []).entries()) {
    if (deletedSet.has(position)) continue
    const override = user.overrides[String(position)]
    const hasCover = covers.has(`${position}.png`) && override !== undefined
    const folderId = user.folderMap[String(position)] ?? ''
    const folderName = folderId ? (folderNameById.get(folderId) ?? '') : ''
    if (folderId) folderCounts.set(folderId, (folderCounts.get(folderId) ?? 0) + 1)
    const favorite = Boolean(folderId)
    if (favorite) favoriteCount += 1
    if (entry.group) groupCounts.set(entry.group, (groupCounts.get(entry.group) ?? 0) + 1)
    const effName = override?.name ? override.name : entry.name
    const effPos = override?.positivePrompt !== undefined ? override.positivePrompt : entry.positivePrompt
    const styleTags = noteTags(effName, effPos)
    entries.push({
      ...entry,
      positiveSuffix: typeof entry.positiveSuffix === 'string' ? entry.positiveSuffix : '',
      id: position,
      ...(override?.name ? { name: override.name } : {}),
      ...(override?.positivePrompt !== undefined ? { positivePrompt: override.positivePrompt } : {}),
      ...(override?.positiveSuffix !== undefined ? { positiveSuffix: override.positiveSuffix } : {}),
      ...(override?.negativePrompt !== undefined ? { negativePrompt: override.negativePrompt } : {}),
      folderId,
      folderName,
      favorite,
      styleTags,
      topArtists: extractTopArtists(effPos),
      edited: override !== undefined,
      user: false,
      hasCover,
      coverVersion: hasCover ? (override.updatedAt ?? '') : ''
    })
  }
  for (const row of user.entries) {
    const hasCover = covers.has(`${row.id}.png`)
    const folderId = user.folderMap[String(row.id)] ?? ''
    const folderName = folderId ? (folderNameById.get(folderId) ?? '') : ''
    if (folderId) folderCounts.set(folderId, (folderCounts.get(folderId) ?? 0) + 1)
    const favorite = Boolean(folderId)
    if (favorite) favoriteCount += 1
    const styleTags = noteTags(row.name, row.positivePrompt)
    entries.push({
      id: row.id,
      name: row.name,
      sequence: row.id,
      positivePrompt: row.positivePrompt,
      positiveSuffix: row.positiveSuffix ?? '',
      negativePrompt: row.negativePrompt,
      chamiPositivePrompt: '',
      chamiNegativePrompt: '',
      group: USER_GROUP,
      folderId,
      folderName,
      favorite,
      styleTags,
      topArtists: extractTopArtists(row.positivePrompt),
      source: '',
      image: null,
      thumb: null,
      edited: false,
      user: true,
      hasCover,
      coverVersion: hasCover ? row.updatedAt : '',
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    })
  }
  const sources = index?.sources ?? []
  const groups = sources
    .map((row) => ({ ...row, count: groupCounts.get(row.group) ?? 0 }))
    .filter((row) => row.count > 0)
  if (user.entries.length > 0) groups.push({ group: USER_GROUP, count: user.entries.length, user: true })
  const folders = user.folders.map((f) => ({ ...f, count: folderCounts.get(f.id) ?? 0 }))
  const styleTags = [...styleTagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
  return {
    index,
    sourceFile: index?.sourceFile ?? '',
    sources,
    entries,
    byId: new Map(entries.map((entry) => [entry.id, entry])),
    groups,
    folders,
    styleTags,
    favoriteCount,
    userCount: user.entries.length
  }
}

/**
 * @param view - the merged view.
 * @param id - an artist id.
 * @returns the entry, or `null`.
 */
export function artistById(view, id) {
  const n = nonNegativeInt(id)
  if (n === null) return null
  return view?.byId?.get(n) ?? null
}

/**
 * Copy a gallery PNG in as one entry's cover.
 * @param id - the artist id.
 * @param pngPath - an already validated absolute path inside the gallery.
 */
async function writeCover(id, pngPath) {
  const bytes = await readFile(pngPath)
  if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw Object.assign(new Error('封面必须是图库里的 PNG 图片'), { status: 400 })
  }
  await atomicWriteFile(coverFileOf(id), bytes)
}

/** @returns whether an archive id exists in the index. */
function isArchiveId(index, id) {
  return Number.isInteger(id) && id >= 0 && id < USER_ARTIST_BASE && id < (index?.entries?.length ?? 0)
}

/**
 * Save an artist string from the workbench.
 *
 * @param config - the loaded configuration.
 * @param input - `{ id?, name, positivePrompt, positiveSuffix?, negativePrompt, folderId? }`.
 * @param coverPath - an already validated gallery PNG to use as the cover, or `null`.
 * @returns `{ id, entry }` with the merged entry.
 */
export async function saveUserArtist(config, input, coverPath = null) {
  const name = String(input?.name ?? '').trim()
  if (name === '') throw Object.assign(new Error('请填写画师串名称'), { status: 400 })
  const positivePrompt = String(input?.positivePrompt ?? '').trim()
  const positiveSuffix = String(input?.positiveSuffix ?? '').trim()
  const negativePrompt = String(input?.negativePrompt ?? '').trim()
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const index = await loadIndex(config.artistIndex)
    const doc = await readUserArtists()
    const hasId = input?.id !== undefined && input?.id !== null && String(input.id).trim() !== ''
    const requested = hasId ? nonNegativeInt(input.id) : null
    if (hasId && requested === null) throw Object.assign(new Error(`无效的画师串 id：${input.id}`), { status: 400 })
    let id

    if (requested !== null && isArchiveId(index, requested)) {
      id = requested
      const previous = doc.overrides[String(id)] ?? {}
      doc.overrides[String(id)] = {
        name,
        positivePrompt,
        positiveSuffix,
        negativePrompt,
        ...(coverPath !== null || previous.cover ? { cover: `${id}.png` } : {}),
        updatedAt: now()
      }
    } else if (requested !== null && requested >= USER_ARTIST_BASE) {
      const at = doc.entries.findIndex((row) => row.id === requested)
      if (at < 0) throw Object.assign(new Error('当前画师串已不存在，请重新选择'), { status: 404 })
      id = requested
      doc.entries[at] = {
        ...doc.entries[at],
        name,
        positivePrompt,
        positiveSuffix,
        negativePrompt,
        ...(coverPath !== null ? { cover: `${id}.png` } : {}),
        updatedAt: now()
      }
    } else if (requested !== null) {
      throw Object.assign(new Error(`没有 id=${input.id} 的画师串`), { status: 404 })
    } else {
      id = doc.nextId
      doc.nextId = id + 1
      doc.entries.push({
        id,
        name,
        positivePrompt,
        positiveSuffix,
        negativePrompt,
        ...(coverPath !== null ? { cover: `${id}.png` } : {}),
        createdAt: now(),
        updatedAt: now()
      })
    }
    if (input?.folderId !== undefined) {
      const fid = String(input.folderId ?? '').trim()
      if (fid === '') delete doc.folderMap[String(id)]
      else if (doc.folders.some((f) => f.id === fid)) doc.folderMap[String(id)] = fid
    }
    if (coverPath !== null) await writeCover(id, coverPath)
    await writeUserArtists(doc)
    return { id, entry: artistById(await loadArtists(config), id) }
  })
}

/**
 * Replace only the cover of one entry (「替换画师串预览」); the text is untouched.
 * @param config - the loaded configuration.
 * @param id - an archive or user id.
 * @param coverPath - an already validated gallery PNG.
 * @returns `{ id, entry }`.
 */
export async function setArtistCover(config, id, coverPath) {
  const n = nonNegativeInt(id)
  if (n === null) throw Object.assign(new Error('请先选择画师串'), { status: 400 })
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const index = await loadIndex(config.artistIndex)
    const doc = await readUserArtists()
    if (isArchiveId(index, n)) {
      doc.overrides[String(n)] = { ...(doc.overrides[String(n)] ?? {}), cover: `${n}.png`, updatedAt: now() }
    } else {
      const at = doc.entries.findIndex((row) => row.id === n)
      if (at < 0) throw Object.assign(new Error('请先选择画师串'), { status: 404 })
      doc.entries[at] = { ...doc.entries[at], cover: `${n}.png`, updatedAt: now() }
    }
    await writeCover(n, coverPath)
    await writeUserArtists(doc)
    return { id: n, entry: artistById(await loadArtists(config), n) }
  })
}

/**
 * Delete a user entry, or revert an archive entry to its archived text and
 * image by dropping its override. The cover file goes with either.
 * @param config - the loaded configuration.
 * @param id - an archive or user id.
 * @returns `{ id, removed: 'entry' | 'override', entry }`.
 */
export async function deleteUserArtist(config, id) {
  const n = nonNegativeInt(id)
  if (n === null) throw Object.assign(new Error(`无效的画师串 id：${id}`), { status: 400 })
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    let removed
    if (n >= USER_ARTIST_BASE) {
      const before = doc.entries.length
      doc.entries = doc.entries.filter((row) => row.id !== n)
      if (doc.entries.length === before) throw Object.assign(new Error(`没有 id=${id} 的自建画师串`), { status: 404 })
      delete doc.folderMap[String(n)]
      removed = 'entry'
    } else {
      if (doc.overrides[String(n)] === undefined) throw Object.assign(new Error(`画师串 #${id} 没有改动，无需还原`), { status: 404 })
      delete doc.overrides[String(n)]
      removed = 'override'
    }
    await writeUserArtists(doc)
    await rm(coverFileOf(n), { force: true })
    const entry = removed === 'override' ? artistById(await loadArtists(config), n) : null
    return { id: n, removed, entry }
  })
}

// --------------------------------------------------------- virtual folders --

/** Create or rename a virtual artist folder. */
export async function saveArtistFolder(config, input) {
  const name = String(input?.name ?? '').trim()
  if (name === '') throw Object.assign(new Error('请填写文件夹名称'), { status: 400 })
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    const targetId = input?.id !== undefined && input?.id !== null && String(input.id).trim() !== '' ? String(input.id).trim() : null
    let folder
    if (targetId !== null) {
      const at = doc.folders.findIndex((f) => f.id === targetId)
      if (at < 0) throw Object.assign(new Error('文件夹不存在'), { status: 404 })
      folder = { ...doc.folders[at], name, updatedAt: now() }
      doc.folders[at] = folder
    } else {
      folder = { id: `af-${randomUUID().slice(0, 8)}`, name, order: doc.folders.length, createdAt: now(), updatedAt: now() }
      doc.folders.push(folder)
    }
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    return { ok: true, folder: view.folders.find((f) => f.id === folder.id) ?? folder, folders: view.folders }
  })
}

/** Delete a virtual artist collection folder; artists inside become unfiled (never deleted). */
export async function deleteArtistFolder(config, id) {
  const targetId = String(id ?? '').trim()
  if (targetId === '') throw Object.assign(new Error('folder id is required'), { status: 400 })
  if (targetId === 'af-default') {
    throw Object.assign(new Error('默认收藏夹不可删除（支持重命名或移出条目）'), { status: 400 })
  }
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    doc.folders = doc.folders.filter((f) => f.id !== targetId)
    for (const [k, v] of Object.entries(doc.folderMap)) {
      if (v === targetId) delete doc.folderMap[k]
    }
    doc.favorites = Object.keys(doc.folderMap).map(Number)
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    return { ok: true, folders: view.folders, favoriteCount: view.favoriteCount }
  })
}

/** Assign one or more artist IDs to a collection folder (empty `folderId` unfiles/unfavorites them). */
export async function assignArtistFolder(config, { ids, folderId = '' }) {
  const list = (Array.isArray(ids) ? ids : [ids]).map(nonNegativeInt).filter((n) => n !== null)
  if (list.length === 0) throw Object.assign(new Error('请至少选择一条画师串'), { status: 400 })
  const fid = String(folderId ?? '').trim()
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    if (fid !== '' && !doc.folders.some((f) => f.id === fid)) {
      throw Object.assign(new Error('目标收藏夹不存在'), { status: 404 })
    }
    for (const id of list) {
      if (fid === '') delete doc.folderMap[String(id)]
      else doc.folderMap[String(id)] = fid
    }
    doc.favorites = Object.keys(doc.folderMap).map(Number)
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    return { ok: true, count: list.length, folderId: fid, folders: view.folders, favoriteCount: view.favoriteCount }
  })
}

/**
 * Collect / move / uncollect an artist string into a collection folder (`af-default` by default).
 */
export async function toggleArtistFavorite(config, id, forced, folderId) {
  const n = nonNegativeInt(id)
  if (n === null) throw Object.assign(new Error(`无效的画师串 id：${id}`), { status: 400 })
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    const currentFolder = doc.folderMap[String(n)] ?? ''
    const reqFolder = typeof folderId === 'string' ? folderId.trim() : undefined
    let nextState
    if (reqFolder === '') nextState = false
    else if (reqFolder && doc.folders.some((f) => f.id === reqFolder)) nextState = true
    else if (typeof forced === 'boolean') nextState = forced
    else nextState = !currentFolder

    if (nextState) {
      const targetFid = reqFolder && doc.folders.some((f) => f.id === reqFolder) ? reqFolder : (currentFolder || 'af-default')
      doc.folderMap[String(n)] = targetFid
    } else {
      delete doc.folderMap[String(n)]
    }
    doc.favorites = Object.keys(doc.folderMap).map(Number)
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    const assigned = doc.folderMap[String(n)] ?? ''
    return {
      ok: true,
      id: n,
      favorite: Boolean(assigned),
      folderId: assigned,
      folders: view.folders,
      favoriteCount: view.favoriteCount
    }
  })
}

/**
 * Permanently delete one or more artist strings (supports both user-created entries
 * and imported archive entries via tombstone `deletedIds` so remaining archive IDs never shift).
 */
export async function deleteArtistsBatch(config, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map(nonNegativeInt).filter((n) => n !== null))]
  if (list.length === 0) throw Object.assign(new Error('请先选择要删除的画师串'), { status: 400 })
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const doc = await readUserArtists()
    const deletedSet = new Set(doc.deletedIds ?? [])
    const userRemoveSet = new Set()
    for (const id of list) {
      delete doc.folderMap[String(id)]
      if (id >= USER_ARTIST_BASE) {
        userRemoveSet.add(id)
      } else {
        deletedSet.add(id)
        delete doc.overrides[String(id)]
      }
      await rm(coverFileOf(id), { force: true }).catch(() => {})
    }
    if (userRemoveSet.size > 0) {
      doc.entries = doc.entries.filter((row) => !userRemoveSet.has(row.id))
    }
    doc.deletedIds = [...deletedSet]
    doc.favorites = Object.keys(doc.folderMap).map(Number)
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    return {
      ok: true,
      deleted: list,
      deletedCount: list.length,
      count: view.entries.length,
      folders: view.folders,
      favoriteCount: view.favoriteCount
    }
  })
}

/**
 * Deduplicate & reconcile user-saved entries (`我的画师串`) against both each other
 * and the archive index (by normalized prompt fingerprint or normalized name).
 *
 * Preserves covers, favorite stars, and virtual folder assignments when merging!
 */
export async function dedupeArtists(config) {
  return withFileLock(USER_ARTISTS_FILE, async () => {
    const index = await loadIndex(config.artistIndex)
    const doc = await readUserArtists()
    const covers = await coverNames()
    const deletedSet = new Set(doc.deletedIds ?? [])
    const favSet = new Set(doc.favorites ?? [])

    const archivePromptMap = new Map()
    const archiveNameMap = new Map()
    for (const [pos, entry] of (index?.entries ?? []).entries()) {
      if (deletedSet.has(pos)) continue
      const ov = doc.overrides[String(pos)]
      const pKey = normalizePromptKey(
        ov?.positivePrompt ?? entry.positivePrompt,
        ov?.positiveSuffix ?? entry.positiveSuffix ?? '',
        ov?.negativePrompt ?? entry.negativePrompt
      )
      const nKey = normalizeNameKey(ov?.name ?? entry.name)
      if (pKey && !pKey.startsWith('\u0000')) archivePromptMap.set(pKey, pos)
      if (nKey) archiveNameMap.set(nKey, pos)
    }

    const seenUserPrompt = new Map()
    const seenUserName = new Map()
    const keptUser = []
    let mergedIntoArchive = 0
    let removedUserDups = 0

    for (const row of doc.entries) {
      const pKey = normalizePromptKey(row.positivePrompt, row.positiveSuffix ?? '', row.negativePrompt)
      const nKey = normalizeNameKey(row.name)
      const archAt =
        (pKey && !pKey.startsWith('\u0000') ? archivePromptMap.get(pKey) : undefined) ??
        (nKey ? archiveNameMap.get(nKey) : undefined)

      if (archAt !== undefined) {
        // Migrate folder, favorite, and cover (if archive lacks one) onto the archive entry!
        if (favSet.has(row.id)) {
          favSet.delete(row.id)
          favSet.add(archAt)
        }
        if (doc.folderMap[String(row.id)] && !doc.folderMap[String(archAt)]) {
          doc.folderMap[String(archAt)] = doc.folderMap[String(row.id)]
        }
        delete doc.folderMap[String(row.id)]
        const archEntry = index.entries[archAt]
        const existingOv = doc.overrides[String(archAt)] ?? {}
        let mergedCover = existingOv.cover
        if (covers.has(`${row.id}.png`) && !covers.has(`${archAt}.png`)) {
          await rename(coverFileOf(row.id), coverFileOf(archAt)).catch(() => {})
          mergedCover = `${archAt}.png`
        } else {
          await rm(coverFileOf(row.id), { force: true }).catch(() => {})
        }
        doc.overrides[String(archAt)] = {
          ...existingOv,
          name: row.name || existingOv.name || archEntry.name,
          positivePrompt: row.positivePrompt || existingOv.positivePrompt || archEntry.positivePrompt,
          positiveSuffix: row.positiveSuffix ?? existingOv.positiveSuffix ?? archEntry.positiveSuffix ?? '',
          negativePrompt: row.negativePrompt ?? existingOv.negativePrompt ?? archEntry.negativePrompt,
          ...(mergedCover ? { cover: mergedCover } : {}),
          updatedAt: now()
        }
        mergedIntoArchive += 1
        continue
      }

      const prevIdx =
        (pKey && !pKey.startsWith('\u0000') ? seenUserPrompt.get(pKey) : undefined) ??
        (nKey ? seenUserName.get(nKey) : undefined)

      if (prevIdx !== undefined) {
        // Later user entry overwrites earlier duplicate user entry while keeping its cover/folder/fav.
        const prev = keptUser[prevIdx]
        if (favSet.has(row.id)) {
          favSet.delete(row.id)
          favSet.add(prev.id)
        }
        const folderId = doc.folderMap[String(row.id)] || doc.folderMap[String(prev.id)] || ''
        if (folderId) doc.folderMap[String(prev.id)] = folderId
        delete doc.folderMap[String(row.id)]
        keptUser[prevIdx] = {
          ...prev,
          name: row.name,
          positivePrompt: row.positivePrompt,
          positiveSuffix: row.positiveSuffix ?? '',
          negativePrompt: row.negativePrompt,
          updatedAt: now()
        }
        await rm(coverFileOf(row.id), { force: true }).catch(() => {})
        removedUserDups += 1
        continue
      }

      const idx = keptUser.length
      keptUser.push(row)
      if (pKey && !pKey.startsWith('\u0000')) seenUserPrompt.set(pKey, idx)
      if (nKey) seenUserName.set(nKey, idx)
    }

    doc.entries = keptUser
    doc.favorites = [...favSet]
    await writeUserArtists(doc)
    const view = await loadArtists(config)
    const removed = mergedIntoArchive + removedUserDups
    return {
      ok: true,
      mergedIntoArchive,
      removedUserDups,
      mergedUser: removed,
      removed,
      total: view.entries.length
    }
  })
}
