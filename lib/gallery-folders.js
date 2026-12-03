/**
 * dsh-nai-imagegen — virtual folder organization for gallery works.
 *
 * Keeps PNG files in place on disk so chat-embedded image URLs, sidecar
 * `.meta.json` records, and retention rules never break.
 *
 * Stored in `STATE_DIR/gallery-folders.json`:
 *   { schemaVersion: 1,
 *     folders: [{ id, name, order, createdAt, updatedAt }],
 *     items:   { [filename]: folderId } }
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { STATE_DIR } from './config.js'
import { atomicWriteFile, fileRevision, readJsonSafe, withFileLock } from './json-store.js'
import { optionalNumber } from './num.js'

export const GALLERY_FOLDERS_FILE = join(STATE_DIR, 'gallery-folders.json')
export const DEFAULT_GALLERY_FOLDER_ID = 'gf-default'

let cache = null
let cacheStamp = null

const now = () => new Date().toISOString()

function normalize(raw) {
  const folders = (Array.isArray(raw?.folders) ? raw.folders : [])
    .filter((row) => row !== null && typeof row === 'object')
    .map((row, index) => ({
      id: String(row.id || randomUUID()).trim() || randomUUID(),
      name: String(row.name ?? '').trim() || '未命名收藏夹',
      builtin: String(row.id ?? '').trim() === DEFAULT_GALLERY_FOLDER_ID || row.builtin === true,
      order: optionalNumber(row.order) ?? index,
      createdAt: String(row.createdAt || now()),
      updatedAt: String(row.updatedAt || now())
    }))
    .sort((a, b) => a.order - b.order)
  if (!folders.some((f) => f.id === DEFAULT_GALLERY_FOLDER_ID)) {
    folders.unshift({
      id: DEFAULT_GALLERY_FOLDER_ID,
      name: '默认收藏夹',
      builtin: true,
      order: -1,
      createdAt: now(),
      updatedAt: now()
    })
  }
  const validIds = new Set(folders.map((f) => f.id))
  const items = {}
  for (const [name, folderId] of Object.entries(raw?.items ?? {})) {
    const cleanName = String(name ?? '').trim()
    const fid = String(folderId ?? '').trim()
    if (cleanName === '' || !validIds.has(fid)) continue
    items[cleanName] = fid
  }
  return { schemaVersion: 1, folders, items }
}

export async function loadGalleryFolders() {
  const stamp = await fileRevision(GALLERY_FOLDERS_FILE)
  if (cache !== null && stamp === cacheStamp) return structuredClone(cache)
  const loaded = await readJsonSafe(GALLERY_FOLDERS_FILE)
  const doc = normalize(loaded.data ?? {})
  cache = doc
  cacheStamp = stamp
  return structuredClone(doc)
}

async function store(doc) {
  const next = normalize(doc)
  await atomicWriteFile(GALLERY_FOLDERS_FILE, `${JSON.stringify(next, null, 2)}\n`)
  cache = next
  cacheStamp = await fileRevision(GALLERY_FOLDERS_FILE)
  return structuredClone(next)
}

/** Create or rename a virtual gallery folder. */
export async function saveGalleryFolder(input) {
  const name = String(input?.name ?? '').trim()
  if (name === '') throw Object.assign(new Error('请填写文件夹名称'), { status: 400 })
  return withFileLock(GALLERY_FOLDERS_FILE, async () => {
    const doc = await loadGalleryFolders()
    const targetId = input?.id !== undefined && input?.id !== null && String(input.id).trim() !== '' ? String(input.id).trim() : null
    let folder
    if (targetId !== null) {
      const at = doc.folders.findIndex((f) => f.id === targetId)
      if (at < 0) throw Object.assign(new Error('文件夹不存在'), { status: 404 })
      folder = { ...doc.folders[at], name, updatedAt: now() }
      doc.folders[at] = folder
    } else {
      folder = { id: `gf-${randomUUID().slice(0, 8)}`, name, order: doc.folders.length, createdAt: now(), updatedAt: now() }
      doc.folders.push(folder)
    }
    const saved = await store(doc)
    return { ok: true, folder: saved.folders.find((f) => f.id === folder.id) ?? folder, folders: saved.folders }
  })
}

/** Delete a virtual gallery folder; images inside become unfiled (never deleted from disk). */
export async function deleteGalleryFolder(id) {
  const targetId = String(id ?? '').trim()
  if (targetId === '') throw Object.assign(new Error('folder id is required'), { status: 400 })
  if (targetId === DEFAULT_GALLERY_FOLDER_ID) {
    throw Object.assign(new Error('默认收藏夹不可删除（支持重命名或移出作品）'), { status: 400 })
  }
  return withFileLock(GALLERY_FOLDERS_FILE, async () => {
    const doc = await loadGalleryFolders()
    doc.folders = doc.folders.filter((f) => f.id !== targetId)
    for (const [file, fid] of Object.entries(doc.items)) {
      if (fid === targetId) delete doc.items[file]
    }
    const saved = await store(doc)
    return { ok: true, folders: saved.folders }
  })
}

/** Assign one or more gallery PNG filenames to a virtual folder (empty `folderId` unfiles). */
export async function assignGalleryFolder({ names, folderId = '' }) {
  const list = (Array.isArray(names) ? names : [names]).map((n) => String(n ?? '').trim()).filter(Boolean)
  if (list.length === 0) throw Object.assign(new Error('请至少选择一张作品'), { status: 400 })
  const fid = String(folderId ?? '').trim()
  return withFileLock(GALLERY_FOLDERS_FILE, async () => {
    const doc = await loadGalleryFolders()
    if (fid !== '' && !doc.folders.some((f) => f.id === fid)) {
      throw Object.assign(new Error('目标文件夹不存在'), { status: 404 })
    }
    for (const name of list) {
      if (fid === '') delete doc.items[name]
      else doc.items[name] = fid
    }
    const saved = await store(doc)
    return { ok: true, count: list.length, folderId: fid, folders: saved.folders }
  })
}

/** Remove deleted filenames from the virtual folder map. */
export async function pruneDeletedGalleryFiles(names) {
  const list = (Array.isArray(names) ? names : []).map((n) => String(n ?? '').trim()).filter(Boolean)
  if (list.length === 0) return
  return withFileLock(GALLERY_FOLDERS_FILE, async () => {
    const doc = await loadGalleryFolders()
    let dirty = false
    for (const name of list) {
      if (name in doc.items) {
        delete doc.items[name]
        dirty = true
      }
    }
    if (dirty) await store(doc)
  })
}

/** Attach live counts to folders given the current list of filenames on disk. */
export function summarizeGalleryFolders(doc, allFileNames) {
  const present = new Set(allFileNames)
  const counts = new Map()
  for (const [file, fid] of Object.entries(doc.items ?? {})) {
    if (!present.has(file)) continue
    counts.set(fid, (counts.get(fid) ?? 0) + 1)
  }
  return (doc.folders ?? []).map((f) => ({ ...f, count: counts.get(f.id) ?? 0 }))
}
