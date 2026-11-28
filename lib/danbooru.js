/**
 * dsh-nai-imagegen — Danbooru v2 public tag search & categorized catalog sync.
 *
 * Uses `lib/net.js` (`httpRequest`) so the user's configured HTTP/HTTPS proxy
 * applies automatically with zero external dependencies.
 *
 * Danbooru tag categories:
 *   0 = General (通用)
 *   1 = Artist  (画师)
 *   3 = Copyright (作品)
 *   4 = Character (角色)
 *   5 = Meta (画质/元数据)
 */
import { httpRequest } from './net.js'

export const DANBOORU_DEFAULT_BASE = 'https://danbooru.donmai.us'

export const DANBOORU_CATEGORIES = [
  { id: 0, slug: 'general', label: '通用', en: 'General' },
  { id: 4, slug: 'character', label: '角色', en: 'Character' },
  { id: 3, slug: 'copyright', label: '作品', en: 'Copyright' },
  { id: 1, slug: 'artist', label: '画师', en: 'Artist' },
  { id: 5, slug: 'meta', label: '画质元数据', en: 'Meta' }
]

const CATEGORY_MAP = new Map(DANBOORU_CATEGORIES.map((c) => [c.id, c]))

/** Convert Danbooru snake_case tag names to NovelAI space-separated tags (keeping kaomoji intact). */
export function formatDanbooruTag(rawName, category = 0) {
  const raw = String(rawName ?? '').trim()
  if (raw === '') return ''
  // Kaomoji like ^_^, >_<, o_o stay untouched.
  const isKaomoji = /^[^a-zA-Z0-9]+$/.test(raw) || /[_^<>()=]{2,}/.test(raw) && !/[a-z]{2,}/i.test(raw)
  const spaced = isKaomoji ? raw : raw.replace(/_/g, ' ')
  return Number(category) === 1 && !/^artist:/i.test(spaced) ? `artist:${spaced}` : spaced
}

/**
 * Search Danbooru tags live.
 * @param options - `{ query?, category?, limit?, page?, baseUrl?, proxy?, timeoutMs? }`.
 */
export async function searchDanbooruTags(options = {}) {
  const baseUrl = String(options.baseUrl || DANBOORU_DEFAULT_BASE).replace(/\/+$/, '')
  const limit = Math.min(100, Math.max(1, Math.floor(Number(options.limit) || 40)))
  const page = Math.max(1, Math.floor(Number(options.page) || 1))
  const params = new URLSearchParams({
    'search[order]': 'count',
    'search[hide_empty]': 'yes',
    limit: String(limit),
    page: String(page)
  })
  const query = String(options.query ?? '').trim().replace(/\s+/g, '_')
  if (query !== '') {
    params.set('search[name_matches]', query.includes('*') ? query : `*${query}*`)
  }
  if (options.category !== undefined && options.category !== null && String(options.category).trim() !== '') {
    const cat = Number(options.category)
    if (CATEGORY_MAP.has(cat)) params.set('search[category]', String(cat))
  }

  const url = `${baseUrl}/tags.json?${params.toString()}`
  const response = await httpRequest({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'dsh-nai-imagegen/1.0 (https://github.com/kalinkamineral/dsh-nai-imagegen)'
    },
    proxy: options.proxy,
    timeoutMs: options.timeoutMs ?? 20_000,
    totalTimeoutMs: options.timeoutMs ?? 20_000
  })
  if (response.status !== 200) {
    throw Object.assign(new Error(`Danbooru 返回 HTTP ${response.status}`), { status: response.status >= 400 && response.status < 500 ? 502 : 502 })
  }
  let parsed
  try {
    parsed = JSON.parse(response.body.toString('utf8'))
  } catch (error) {
    throw Object.assign(new Error(`Danbooru 返回了无效 JSON：${error.message}`), { status: 502 })
  }
  if (!Array.isArray(parsed)) {
    throw Object.assign(new Error('Danbooru 返回格式异常（预期为标签数组）'), { status: 502 })
  }
  const tags = parsed
    .filter((row) => row && typeof row === 'object' && typeof row.name === 'string' && row.name.trim() !== '')
    .map((row) => {
      const cat = CATEGORY_MAP.get(Number(row.category)) ?? { id: Number(row.category) || 0, slug: 'other', label: '其他', en: 'Other' }
      const rawName = row.name.trim()
      return {
        id: Number(row.id) || 0,
        rawName,
        tag: formatDanbooruTag(rawName, cat.id),
        category: cat.id,
        categoryLabel: cat.label,
        categoryEn: cat.en,
        postCount: Number(row.post_count) || 0
      }
    })
  return { tags, page, query }
}

/**
 * Pull top popular tags across Danbooru categories and assemble a Tag Market
 * (`kind: "tag"`) catalog ready for `importMarket` or `mergeMarket`.
 */
export async function fetchDanbooruCatalog(options = {}) {
  const wanted = Array.isArray(options.categories) && options.categories.length > 0
    ? options.categories.map(Number).filter((id) => CATEGORY_MAP.has(id))
    : [0, 5, 4, 3, 1]
  const perCategory = Math.min(100, Math.max(10, Math.floor(Number(options.perCategory) || 60)))
  const libraries = []
  const entries = []
  const now = new Date().toISOString()

  for (const catId of wanted) {
    const meta = CATEGORY_MAP.get(catId)
    const libId = `danbooru-${meta.slug}`
    const { tags } = await searchDanbooruTags({
      category: catId,
      limit: perCategory,
      baseUrl: options.baseUrl,
      proxy: options.proxy,
      timeoutMs: options.timeoutMs
    })
    if (tags.length === 0) continue
    libraries.push({
      schemaVersion: 1,
      id: libId,
      name: `Danbooru · ${meta.label}`,
      active: true,
      kind: 'danbooru',
      createdAt: now,
      updatedAt: now
    })
    for (const item of tags) {
      const countText = item.postCount >= 1000 ? `${(item.postCount / 1000).toFixed(item.postCount >= 10000 ? 0 : 1)}k` : String(item.postCount)
      entries.push({
        schemaVersion: 1,
        id: `db-${item.id || item.rawName}`,
        libraryId: libId,
        key: `Danbooru·${meta.label}·${item.tag} (${countText})`,
        value: item.tag,
        active: true,
        createdAt: now,
        updatedAt: now
      })
    }
  }

  return {
    schemaVersion: 1,
    kind: 'tag',
    exportedAt: now,
    libraries,
    entries
  }
}
