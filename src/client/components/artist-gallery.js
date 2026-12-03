/**
 * Multi-view Artist String Gallery (`poster` | `grid` | `list`) with smart style-tag
 * organization, favorites (`★`), coverless editorial poster fallback, 1-click sample cover
 * generation, and 1-click duplicate cleanup.
 */
const React = require('react')
const h = React.createElement

const VIEW_STORAGE_KEY = 'nai-artist-view-mode'

function readSavedView() {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(VIEW_STORAGE_KEY) : null
    if (v === 'poster' || v === 'grid' || v === 'list') return v
  } catch {
    /* ignore */
  }
  return 'poster'
}

function saveView(mode) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VIEW_STORAGE_KEY, mode)
  } catch {
    /* ignore */
  }
}

function hashHue(text) {
  const s = String(text ?? '').trim()
  let hash = 0
  for (const ch of s) hash = (hash * 31 + ch.codePointAt(0)) >>> 0
  return hash % 360
}

function monogramOf(name) {
  const clean = String(name ?? '')
    .trim()
    .replace(/^[#0-9.\-_·\s]+/, '')
  const parts = clean.split(/[-－—（(\s/·]/).filter(Boolean)
  const target = parts[0] || clean || '?'
  return Array.from(target).slice(0, 3).join('')
}

function ViewIcon({ mode }) {
  if (mode === 'poster') {
    return h(
      'svg',
      { width: 13, height: 13, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': 'true' },
      h('rect', { x: 1.5, y: 1.5, width: 4.8, height: 11, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('line', { x1: 2.6, y1: 10.2, x2: 5.2, y2: 10.2, stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      h('rect', { x: 7.7, y: 1.5, width: 4.8, height: 11, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('line', { x1: 8.8, y1: 10.2, x2: 11.4, y2: 10.2, stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' })
    )
  }
  if (mode === 'grid') {
    return h(
      'svg',
      { width: 13, height: 13, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': 'true' },
      h('rect', { x: 1.5, y: 1.5, width: 4.6, height: 4.6, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { x: 7.9, y: 1.5, width: 4.6, height: 4.6, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { x: 1.5, y: 7.9, width: 4.6, height: 4.6, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { x: 7.9, y: 7.9, width: 4.6, height: 4.6, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 })
    )
  }
  return h(
    'svg',
    { width: 13, height: 13, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': 'true' },
    h('line', { x1: 2, y1: 3.2, x2: 12, y2: 3.2, stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    h('line', { x1: 2, y1: 7, x2: 12, y2: 7, stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    h('line', { x1: 2, y1: 10.8, x2: 12, y2: 10.8, stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })
  )
}

/**
 * Editorial typography poster fallback for artist strings without a sample image.
 */
function EditorialPosterArt({ row }) {
  const hue = hashHue(row.name)
  const topList = Array.isArray(row.topArtists) && row.topArtists.length > 0 ? row.topArtists : []
  const tags = Array.isArray(row.styleTags) ? row.styleTags.slice(0, 2) : []
  return h(
    'span',
    { className: 'nai-s-artposter-fallback', style: { '--hue': hue } },
    h('span', { className: 'nai-s-artposter-wm', 'aria-hidden': 'true' }, monogramOf(row.name)),
    topList.length > 0
      ? h(
          'span',
          { className: 'nai-s-artposter-authors nai-s-mono' },
          topList.slice(0, 3).map((a, idx) => h('span', { key: idx, className: 'nai-s-artposter-author' }, a))
        )
      : row.snippet
        ? h('span', { className: 'nai-s-artposter-snip nai-s-mono' }, String(row.snippet).slice(0, 72))
        : null,
    tags.length > 0
      ? h(
          'span',
          { className: 'nai-s-artposter-tags' },
          tags.map((tg) => h('i', { key: tg }, tg))
        )
      : null
  )
}

function ArtistGallery(props) {
  const {
    artists = [],
    activeId = -1,
    totalCount = 0,
    favoriteCount = 0,
    styleTags = [],
    activeStyleTag = '',
    favoriteOnly = false,
    groups = [],
    activeGroup = '',
    folders = [],
    busy = '',
    compact = false,
    includeNoneCard = false,
    artistThumb,
    onPick,
    onPreview,
    onToggleFavorite,
    onFilterChange,
    onGenerateCover,
    onAssignFolder,
    onDedupe,
    t = (k) => k
  } = props

  const [viewMode, setViewMode] = React.useState(readSavedView)
  const changeView = (mode) => {
    setViewMode(mode)
    saveView(mode)
  }

  const emitFilter = (patch) => {
    if (typeof onFilterChange === 'function') {
      onFilterChange({
        styleTag: activeStyleTag,
        favoriteOnly,
        group: activeGroup,
        ...patch
      })
    }
  }

  const hasCoverPic = (row) => Boolean(row.hasThumb || row.hasImage || row.hasCover)
  const isAllSmart = !favoriteOnly && activeStyleTag === ''

  return h(
    'div',
    { className: `nai-s-artgal${compact ? ' is-compact' : ''}` },
    // ---- Top Smart Filter + View Switcher Bar ----
    h(
      'div',
      { className: 'nai-s-artgal-bar' },
      h(
        'div',
        { className: 'nai-s-artgal-chips', role: 'group', 'aria-label': t('artistSmartFilter') },
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-chip',
            'aria-pressed': isAllSmart ? 'true' : 'false',
            onClick: () => emitFilter({ favoriteOnly: false, styleTag: '' })
          },
          t('sideStyleAll'),
          h('span', { className: 'nai-s-chip-n' }, String(totalCount))
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-chip',
            'aria-pressed': favoriteOnly ? 'true' : 'false',
            onClick: () => emitFilter({ favoriteOnly: !favoriteOnly })
          },
          `★ ${t('artistFavorites')}`,
          favoriteCount > 0 ? h('span', { className: 'nai-s-chip-n' }, String(favoriteCount)) : null
        ),
        styleTags.slice(0, compact ? 6 : 12).map((item) =>
          h(
            'button',
            {
              key: item.tag,
              type: 'button',
              className: 'nai-s-chip',
              'aria-pressed': activeStyleTag === item.tag ? 'true' : 'false',
              onClick: () => emitFilter({ styleTag: activeStyleTag === item.tag ? '' : item.tag })
            },
            item.tag,
            h('span', { className: 'nai-s-chip-n' }, String(item.count))
          )
        )
      ),
      h(
        'div',
        { className: 'nai-s-artgal-tools' },
        groups.length > 1
          ? h(
              'select',
              {
                className: 'nai-s-in nai-s-artgal-src',
                'aria-label': t('artistSourceFilter'),
                title: t('artistSourceFilterHint'),
                value: activeGroup,
                onChange: (event) => emitFilter({ group: event.target.value })
              },
              h('option', { value: '' }, `${t('artistSourceAll')} (${groups.length})`),
              groups.map((g) => h('option', { key: g.group, value: g.group }, `${g.group} (${g.count})`))
            )
          : null,
        !compact && onDedupe && totalCount > 1
          ? h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'data-kind': 'ghost',
                'data-size': 's',
                disabled: busy === 'artist-dedupe',
                title: t('artistDedupeHint'),
                onClick: onDedupe
              },
              busy === 'artist-dedupe' ? t('artistDeduping') : t('artistDedupeBtn')
            )
          : null,
        h(
          'div',
          { className: 'nai-s-viewseg', role: 'group', 'aria-label': t('artistViewMode') },
          [
            ['poster', t('artistViewPoster')],
            ['grid', t('artistViewGrid')],
            ['list', t('artistViewList')]
          ].map(([mode, label]) =>
            h(
              'button',
              {
                key: mode,
                type: 'button',
                className: 'nai-s-viewbtn',
                'aria-pressed': viewMode === mode ? 'true' : 'false',
                title: label,
                onClick: () => changeView(mode)
              },
              h(ViewIcon, { mode }),
              !compact ? h('span', null, label) : null
            )
          )
        )
      )
    ),

    // ---- Empty states ----
    totalCount === 0
      ? h(
          'div',
          { className: 'nai-s-stack' },
          h('p', { className: 'nai-s-hint' }, t('sideArtistEmpty')),
          h('code', { className: 'nai-s-cmd' }, 'node import-artists.mjs <画师串.json> [更多.json …]')
        )
      : artists.length === 0 && !includeNoneCard
        ? h('div', { className: 'nai-s-empty' }, t('sideStyleEmpty'))
        : // ---- View 1: Poster Cards (3:4 full-bleed photo + scrim + overlaid title) ----
          viewMode === 'poster'
          ? h(
              'div',
              { className: `nai-s-artposters${compact ? ' is-compact' : ''}`, role: 'listbox', 'aria-label': t('artist') },
              includeNoneCard
                ? h(
                    'div',
                    { className: 'nai-s-stylecard nai-s-artcard', 'data-selected': activeId < 0 ? '1' : undefined },
                    h(
                      'button',
                      {
                        type: 'button',
                        role: 'option',
                        className: 'nai-s-stylecard-pick',
                        'aria-selected': activeId < 0 ? 'true' : 'false',
                        disabled: busy === 'artist:-1',
                        onClick: () => onPick && onPick(-1)
                      },
                      h('span', { className: 'nai-s-stylecard-art' }, h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, '∅')),
                      h('span', { className: 'nai-s-stylecard-scrim' }),
                      h('span', { className: 'nai-s-stylecard-text' }, h('span', { className: 'nai-s-stylecard-name' }, t('sideStyleOff')))
                    )
                  )
                : null,
              artists.map((row, at) => {
                const selected = activeId === row.id
                const coverGenBusy = busy === `artcover:${row.id}`
                const hasPic = hasCoverPic(row)
                return h(
                  'div',
                  {
                    key: row.id,
                    className: 'nai-s-stylecard nai-s-artcard',
                    'data-selected': selected ? '1' : undefined,
                    'data-busy': coverGenBusy ? '1' : undefined,
                    style: { animationDelay: `${Math.min(at, 10) * 18}ms` }
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'option',
                      className: 'nai-s-stylecard-pick',
                      title: `${row.name}${row.snippet ? `\n${row.snippet}` : ''}`,
                      'aria-selected': selected ? 'true' : 'false',
                      disabled: busy === `artist:${row.id}`,
                      onClick: () => onPick && onPick(row.id)
                    },
                    h(
                      'span',
                      { className: 'nai-s-stylecard-art' },
                      hasPic && artistThumb
                        ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                        : h(EditorialPosterArt, { row })
                    ),
                    h('span', { className: 'nai-s-stylecard-scrim' }),
                    selected ? h('span', { className: 'nai-s-artcard-active' }, `✓ ${t('artistActiveBadge')}`) : null,
                    h(
                      'span',
                      { className: 'nai-s-stylecard-text' },
                      h('span', { className: 'nai-s-stylecard-name' }, row.name),
                      h(
                        'span',
                        { className: 'nai-s-stylecard-meta' },
                        Array.isArray(row.styleTags) && row.styleTags.length > 0
                          ? row.styleTags.slice(0, 2).join(' · ')
                          : row.user
                            ? t('sideArtMine')
                            : row.edited
                              ? t('sideArtEdited')
                              : row.topArtists?.[0] || `#${row.id}`
                      )
                    )
                  ),
                  // Top-left favorite star
                  onToggleFavorite
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'nai-s-artcard-fav',
                          'data-on': row.favorite ? '1' : undefined,
                          'aria-label': t('artistFavoriteToggle'),
                          title: t('artistFavoriteToggle'),
                          onClick: (event) => {
                            event.stopPropagation()
                            onToggleFavorite(row.id, !row.favorite)
                          }
                        },
                        row.favorite ? '★' : '☆'
                      )
                    : null,
                  // Top-right actions: zoom preview (if has cover) + 1-click generate sample cover
                  h(
                    'div',
                    { className: 'nai-s-artcard-acts' },
                    onGenerateCover
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-artcard-act',
                            disabled: busy !== '',
                            title: hasPic ? t('artistRegenCoverHint') : t('artistGenCoverHint'),
                            onClick: (event) => {
                              event.stopPropagation()
                              onGenerateCover(row)
                            }
                          },
                          coverGenBusy ? '…' : '✦'
                        )
                      : null,
                    hasPic && onPreview
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-artcard-act',
                            title: t('sideStylePreview'),
                            onClick: (event) => {
                              event.stopPropagation()
                              onPreview(row.id)
                            }
                          },
                          '⤢'
                        )
                      : null
                  )
                )
              })
            )
          : // ---- View 2: Clean Grid Cards (thumb top + clear text body below) ----
            viewMode === 'grid'
            ? h(
                'div',
                { className: `nai-s-artgrid${compact ? ' is-compact' : ''}`, role: 'listbox', 'aria-label': t('artist') },
                includeNoneCard
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-artgrid-card',
                        'data-selected': activeId < 0 ? '1' : undefined,
                        onClick: () => onPick && onPick(-1)
                      },
                      h('div', { className: 'nai-s-artgrid-thumb' }, h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, '∅')),
                      h('div', { className: 'nai-s-artgrid-body' }, h('div', { className: 'nai-s-artgrid-title' }, t('sideStyleOff')))
                    )
                  : null,
                artists.map((row) => {
                  const selected = activeId === row.id
                  const hasPic = hasCoverPic(row)
                  const coverGenBusy = busy === `artcover:${row.id}`
                  return h(
                    'div',
                    { key: row.id, className: 'nai-s-artgrid-card', 'data-selected': selected ? '1' : undefined },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-artgrid-main',
                        disabled: busy === `artist:${row.id}`,
                        onClick: () => onPick && onPick(row.id)
                      },
                      h(
                        'div',
                        { className: 'nai-s-artgrid-thumb' },
                        hasPic && artistThumb
                          ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                          : h(EditorialPosterArt, { row })
                      ),
                      h(
                        'div',
                        { className: 'nai-s-artgrid-body' },
                        h('div', { className: 'nai-s-artgrid-title' }, row.name),
                        h(
                          'div',
                          { className: 'nai-s-artgrid-sub nai-s-mono' },
                          (row.topArtists && row.topArtists.length > 0 ? row.topArtists.join(', ') : row.snippet) || `#${row.id}`
                        )
                      )
                    ),
                    h(
                      'div',
                      { className: 'nai-s-artgrid-foot' },
                      onToggleFavorite
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'nai-s-artlist-icon',
                              'data-on': row.favorite ? '1' : undefined,
                              title: t('artistFavoriteToggle'),
                              onClick: () => onToggleFavorite(row.id, !row.favorite)
                            },
                            row.favorite ? '★' : '☆'
                          )
                        : null,
                      Array.isArray(row.styleTags) && row.styleTags[0]
                        ? h('span', { className: 'nai-s-arttag-mini' }, row.styleTags[0])
                        : h('span', { className: 'nai-s-mono nai-s-artid-mini' }, `#${row.id}`),
                      h('span', { className: 'nai-s-sp' }),
                      onGenerateCover
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'nai-s-artlist-icon',
                              disabled: busy !== '',
                              title: hasPic ? t('artistRegenCoverHint') : t('artistGenCoverHint'),
                              onClick: () => onGenerateCover(row)
                            },
                            coverGenBusy ? '…' : '✦'
                          )
                        : null,
                      hasPic && onPreview
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'nai-s-artlist-icon',
                              title: t('sideStylePreview'),
                              onClick: () => onPreview(row.id)
                            },
                            '⤢'
                          )
                        : null
                    )
                  )
                })
              )
            : // ---- View 3: Enhanced Compact List ----
              h(
                'div',
                { className: 'nai-s-artists nai-s-artlist' },
                includeNoneCard
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-artist',
                        'aria-pressed': activeId < 0 ? 'true' : 'false',
                        onClick: () => onPick && onPick(-1)
                      },
                      h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, '∅'),
                      h('span', { className: 'nai-s-artist-name' }, t('sideStyleOff'))
                    )
                  : null,
                artists.map((row) => {
                  const selected = activeId === row.id
                  const hasPic = hasCoverPic(row)
                  const coverGenBusy = busy === `artcover:${row.id}`
                  return h(
                    'div',
                    { key: row.id, className: 'nai-s-artist-wrap' },
                    onToggleFavorite
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-artlist-fav',
                            'data-on': row.favorite ? '1' : undefined,
                            title: t('artistFavoriteToggle'),
                            onClick: () => onToggleFavorite(row.id, !row.favorite)
                          },
                          row.favorite ? '★' : '☆'
                        )
                      : null,
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-artist',
                        title: `${row.name}${row.snippet ? `\n${row.snippet}` : ''}`,
                        'aria-pressed': selected ? 'true' : 'false',
                        disabled: busy === `artist:${row.id}`,
                        onClick: () => onPick && onPick(row.id)
                      },
                      hasPic && artistThumb
                        ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                        : h('span', { className: 'nai-s-swatch', style: { '--hue': hashHue(row.name) } }, monogramOf(row.name)),
                      h(
                        'span',
                        { className: 'nai-s-artist-name' },
                        h(
                          'span',
                          { className: 'nai-s-artlist-row1' },
                          h('b', null, row.name),
                          Array.isArray(row.styleTags)
                            ? row.styleTags.slice(0, 2).map((tg) => h('span', { key: tg, className: 'nai-s-arttag-mini' }, tg))
                            : null
                        ),
                        h(
                          'span',
                          { className: 'nai-s-mono nai-s-artlist-sub' },
                          (row.topArtists && row.topArtists.length > 0 ? row.topArtists.join(' · ') : row.snippet) || `#${row.id}`
                        )
                      )
                    ),
                    onGenerateCover
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-artlist-icon',
                            disabled: busy !== '',
                            title: hasPic ? t('artistRegenCoverHint') : t('artistGenCoverHint'),
                            onClick: () => onGenerateCover(row)
                          },
                          coverGenBusy ? '…' : '✦'
                        )
                      : null,
                    !compact && folders.length > 0 && onAssignFolder
                      ? h(
                          'select',
                          {
                            className: 'nai-s-in nai-s-artist-folder-sel',
                            'aria-label': t('folderAssignLabel'),
                            title: t('folderAssignLabel'),
                            value: row.folderId ?? '',
                            onChange: (event) => onAssignFolder([row.id], event.target.value)
                          },
                          h('option', { value: '' }, '—'),
                          folders.map((f) => h('option', { key: f.id, value: f.id }, f.name))
                        )
                      : null
                  )
                })
              )
  )
}

module.exports = { ArtistGallery }
