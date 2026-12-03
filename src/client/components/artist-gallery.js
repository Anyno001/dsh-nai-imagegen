/**
 * Multi-view Artist String Browser (`card` | `grid` | `list`) with smart style-tag
 * filters, collection folder picker integration, 1-click sample cover generation,
 * 1-click deduplication, and batch multi-select (batch collect / uncollect / delete).
 */
const React = require('react')
const h = React.createElement

const VIEW_STORAGE_KEY = 'nai-artist-view-mode'

function readSavedView() {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(VIEW_STORAGE_KEY) : null
    if (v === 'poster' || v === 'card') return 'card'
    if (v === 'grid' || v === 'list') return v
  } catch {
    /* ignore */
  }
  return 'card'
}

function saveView(mode) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VIEW_STORAGE_KEY, mode)
  } catch {
    /* ignore */
  }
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
  if (mode === 'card') {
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
 * Quiet, clean monochrome placeholder when an artist string has no sample image yet.
 */
function PlainCardFallback({ row }) {
  const topList = Array.isArray(row.topArtists) && row.topArtists.length > 0 ? row.topArtists : []
  const previewText = topList.length > 0 ? topList.join(', ') : String(row.snippet ?? '').slice(0, 72)
  return h(
    'span',
    { className: 'nai-s-artcard-plain' },
    previewText
      ? h('span', { className: 'nai-s-artcard-plain-snip nai-s-mono' }, previewText)
      : h('span', { className: 'nai-s-artcard-plain-mono' }, monogramOf(row.name))
  )
}

function ArtistGallery(props) {
  const {
    artists = [],
    activeId = -1,
    totalCount = 0,
    styleTags = [],
    activeStyleTag = '',
    groups = [],
    activeGroup = '',
    busy = '',
    compact = false,
    favoritesView = false,
    includeNoneCard = false,
    confirmKey = '',
    confirmThen,
    artistThumb,
    onPick,
    onPreview,
    onPromptCollect,
    onFilterChange,
    onGenerateCover,
    onDedupe,
    onBatchCollect,
    onBatchUncollect,
    onBatchDelete,
    t = (k) => k
  } = props

  const [viewMode, setViewMode] = React.useState(readSavedView)
  const [selecting, setSelecting] = React.useState(false)
  const [selectedIds, setSelectedIds] = React.useState([])

  // Clear stale selections if items disappear or view switches
  React.useEffect(() => {
    if (!selecting) return
    const present = new Set(artists.map((r) => r.id))
    setSelectedIds((prev) => prev.filter((id) => present.has(id)))
  }, [artists, selecting])

  const changeView = (mode) => {
    setViewMode(mode)
    saveView(mode)
  }

  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const emitFilter = (patch) => {
    if (typeof onFilterChange === 'function') {
      onFilterChange({
        styleTag: activeStyleTag,
        group: activeGroup,
        ...patch
      })
    }
  }

  const hasCoverPic = (row) => Boolean(row.hasThumb || row.hasImage || row.hasCover)
  const canBatch = !compact && Boolean(onBatchDelete || onBatchCollect)

  const subtitleOf = (row) => {
    if (!favoritesView && row.folderName) return `★ ${row.folderName}`
    if (Array.isArray(row.styleTags) && row.styleTags.length > 0) return row.styleTags.slice(0, 2).join(' · ')
    if (row.user) return t('sideArtMine')
    if (row.edited) return t('sideArtEdited')
    return row.topArtists?.[0] || `#${row.id}`
  }

  return h(
    'div',
    { className: `nai-s-artgal${compact ? ' is-compact' : ''}` },
    // ---- Top Filter + Batch + View Switcher Bar ----
    h(
      'div',
      { className: 'nai-s-artgal-bar' },
      styleTags.length > 0
        ? h(
            'div',
            { className: 'nai-s-artgal-chips', role: 'group', 'aria-label': t('artistSmartFilter') },
            h(
              'button',
              {
                type: 'button',
                className: 'nai-s-chip',
                'aria-pressed': activeStyleTag === '' ? 'true' : 'false',
                onClick: () => emitFilter({ styleTag: '' })
              },
              t('sideStyleAll'),
              !favoritesView ? h('span', { className: 'nai-s-chip-n' }, String(totalCount)) : null
            ),
            styleTags.slice(0, compact ? 6 : 10).map((item) =>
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
          )
        : h('span', { className: 'nai-s-sp' }),
      h(
        'div',
        { className: 'nai-s-artgal-tools' },
        !favoritesView && groups.length > 1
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
        !compact && !favoritesView && onDedupe && totalCount > 1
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
        canBatch && artists.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'data-size': 's',
                'aria-pressed': selecting ? 'true' : 'false',
                onClick: () => {
                  setSelecting((on) => !on)
                  setSelectedIds([])
                }
              },
              selecting ? t('sideCancel') : t('sideSelect')
            )
          : null,
        h(
          'div',
          { className: 'nai-s-viewseg', role: 'group', 'aria-label': t('artistViewMode') },
          [
            ['card', t('artistViewCard')],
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

    // ---- Batch Selection Action Bar ----
    selecting
      ? h(
          'div',
          { className: 'nai-s-row nai-s-batchbar' },
          h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              onClick: () =>
                setSelectedIds(selectedIds.length === artists.length ? [] : artists.map((r) => r.id))
            },
            selectedIds.length === artists.length ? t('batchClearSel') : t('sideSelectAll')
          ),
          h('span', { className: 'nai-s-hint nai-s-mono' }, `${selectedIds.length} / ${artists.length}`),
          h('span', { className: 'nai-s-sp' }),
          onBatchCollect
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'nai-s-btn',
                  'data-size': 's',
                  disabled: selectedIds.length === 0 || busy !== '',
                  onClick: () => onBatchCollect(selectedIds)
                },
                `★ ${t('favBatchCollectBtn')}`
              )
            : null,
          favoritesView && onBatchUncollect
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'nai-s-btn',
                  'data-kind': 'ghost',
                  'data-size': 's',
                  disabled: selectedIds.length === 0 || busy !== '',
                  onClick: async () => {
                    await onBatchUncollect(selectedIds)
                    setSelectedIds([])
                  }
                },
                t('favRemoveShort')
              )
            : null,
          onBatchDelete
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'nai-s-btn',
                  'data-kind': 'danger',
                  'data-size': 's',
                  disabled: selectedIds.length === 0 || busy === 'artist-batch-del',
                  onClick: () => {
                    const act = async () => {
                      await onBatchDelete(selectedIds)
                      setSelectedIds([])
                      setSelecting(false)
                    }
                    if (confirmThen) confirmThen('art:batch-del', act)
                    else act()
                  }
                },
                confirmKey === 'art:batch-del'
                  ? t('sideConfirmDelete')
                  : `${t('sideDeleteSelected')} ${selectedIds.length}`
              )
            : null
        )
      : null,

    // ---- Empty states ----
    totalCount === 0 && !favoritesView
      ? h(
          'div',
          { className: 'nai-s-stack' },
          h('p', { className: 'nai-s-hint' }, t('sideArtistEmpty')),
          h('code', { className: 'nai-s-cmd' }, 'node import-artists.mjs <画师串.json> [更多.json …]')
        )
      : artists.length === 0 && !includeNoneCard
        ? h('div', { className: 'nai-s-empty' }, favoritesView ? t('favArtistEmpty') : t('sideStyleEmpty'))
        : // ---- View 1: Photo Card (`大图`: photo background + overlaid caption, or clean neutral card when coverless) ----
          viewMode === 'card'
          ? h(
              'div',
              { className: `nai-s-artposters${compact ? ' is-compact' : ''}`, role: 'listbox', 'aria-label': t('artist') },
              includeNoneCard && !selecting
                ? h(
                    'div',
                    { className: 'nai-s-stylecard nai-s-artcard', 'data-plain': '1', 'data-selected': activeId < 0 ? '1' : undefined },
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
                      h('span', { className: 'nai-s-stylecard-text nai-s-artcard-plain-text' }, h('span', { className: 'nai-s-stylecard-name' }, t('sideStyleOff')))
                    )
                  )
                : null,
              artists.map((row, at) => {
                const selected = activeId === row.id
                const checked = selecting && selectedIds.includes(row.id)
                const coverGenBusy = busy === `artcover:${row.id}`
                const hasPic = hasCoverPic(row)
                return h(
                  'div',
                  {
                    key: row.id,
                    className: 'nai-s-stylecard nai-s-artcard',
                    'data-plain': hasPic ? undefined : '1',
                    'data-selected': (selecting ? checked : selected) ? '1' : undefined,
                    'data-busy': coverGenBusy ? '1' : undefined,
                    style: { animationDelay: `${Math.min(at, 10) * 16}ms` }
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'option',
                      className: 'nai-s-stylecard-pick',
                      title: `${row.name}${row.snippet ? `\n${row.snippet}` : ''}`,
                      'aria-selected': (selecting ? checked : selected) ? 'true' : 'false',
                      disabled: !selecting && busy === `artist:${row.id}`,
                      onClick: () => {
                        if (selecting) toggleSelectOne(row.id)
                        else if (onPick) onPick(row.id)
                      }
                    },
                    h(
                      'span',
                      { className: 'nai-s-stylecard-art' },
                      hasPic && artistThumb
                        ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                        : h(PlainCardFallback, { row })
                    ),
                    hasPic ? h('span', { className: 'nai-s-stylecard-scrim' }) : null,
                    !selecting && selected ? h('span', { className: 'nai-s-artcard-active' }, `✓ ${t('artistActiveBadge')}`) : null,
                    h(
                      'span',
                      { className: `nai-s-stylecard-text${hasPic ? '' : ' nai-s-artcard-plain-text'}` },
                      h('span', { className: 'nai-s-stylecard-name' }, row.name),
                      h('span', { className: 'nai-s-stylecard-meta' }, subtitleOf(row))
                    )
                  ),
                  selecting
                    ? h(
                        'span',
                        { className: 'nai-s-gal-check', 'data-on': checked ? '1' : undefined, style: { pointerEvents: 'none' } },
                        checked ? '✓' : ''
                      )
                    : onPromptCollect
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `nai-s-artcard-fav${hasPic ? '' : ' is-plain'}`,
                            'data-on': row.favorite ? '1' : undefined,
                            'aria-label': t('artistFavoriteToggle'),
                            title: row.folderName ? `★ ${row.folderName}` : t('artistFavoriteToggle'),
                            onClick: (event) => {
                              event.stopPropagation()
                              onPromptCollect(row)
                            }
                          },
                          row.favorite ? '★' : '☆'
                        )
                      : null,
                  !selecting
                    ? h(
                        'div',
                        { className: `nai-s-artcard-acts${hasPic ? '' : ' is-plain'}` },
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
                    : null
                )
              })
            )
          : // ---- View 2: Grid (`网格`: image above + text below) ----
            viewMode === 'grid'
            ? h(
                'div',
                { className: `nai-s-artgrid${compact ? ' is-compact' : ''}`, role: 'listbox', 'aria-label': t('artist') },
                includeNoneCard && !selecting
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
                  const checked = selecting && selectedIds.includes(row.id)
                  const hasPic = hasCoverPic(row)
                  const coverGenBusy = busy === `artcover:${row.id}`
                  return h(
                    'div',
                    { key: row.id, className: 'nai-s-artgrid-card', 'data-selected': (selecting ? checked : selected) ? '1' : undefined },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-artgrid-main',
                        disabled: !selecting && busy === `artist:${row.id}`,
                        onClick: () => {
                          if (selecting) toggleSelectOne(row.id)
                          else if (onPick) onPick(row.id)
                        }
                      },
                      h(
                        'div',
                        { className: 'nai-s-artgrid-thumb' },
                        hasPic && artistThumb
                          ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                          : h(PlainCardFallback, { row }),
                        selecting
                          ? h('span', { className: 'nai-s-gal-check', 'data-on': checked ? '1' : undefined }, checked ? '✓' : '')
                          : null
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
                    !selecting
                      ? h(
                          'div',
                          { className: 'nai-s-artgrid-foot' },
                          onPromptCollect
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'nai-s-artlist-icon',
                                  'data-on': row.favorite ? '1' : undefined,
                                  title: row.folderName ? `★ ${row.folderName}` : t('artistFavoriteToggle'),
                                  onClick: () => onPromptCollect(row)
                                },
                                row.favorite ? '★' : '☆'
                              )
                            : null,
                          row.folderName && !favoritesView
                            ? h('span', { className: 'nai-s-arttag-mini' }, row.folderName)
                            : Array.isArray(row.styleTags) && row.styleTags[0]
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
                      : null
                  )
                })
              )
            : // ---- View 3: Compact List (`列表`) ----
              h(
                'div',
                { className: 'nai-s-artists nai-s-artlist' },
                includeNoneCard && !selecting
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
                  const checked = selecting && selectedIds.includes(row.id)
                  const hasPic = hasCoverPic(row)
                  const coverGenBusy = busy === `artcover:${row.id}`
                  return h(
                    'div',
                    { key: row.id, className: 'nai-s-artist-wrap' },
                    selecting
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-artlist-fav',
                            'data-on': checked ? '1' : undefined,
                            onClick: () => toggleSelectOne(row.id)
                          },
                          checked ? '☑' : '☐'
                        )
                      : onPromptCollect
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'nai-s-artlist-fav',
                              'data-on': row.favorite ? '1' : undefined,
                              title: row.folderName ? `★ ${row.folderName}` : t('artistFavoriteToggle'),
                              onClick: () => onPromptCollect(row)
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
                        'aria-pressed': (selecting ? checked : selected) ? 'true' : 'false',
                        disabled: !selecting && busy === `artist:${row.id}`,
                        onClick: () => {
                          if (selecting) toggleSelectOne(row.id)
                          else if (onPick) onPick(row.id)
                        }
                      },
                      hasPic && artistThumb
                        ? h('img', { src: artistThumb(row.id, row.coverVersion), alt: '', loading: 'lazy' })
                        : h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, monogramOf(row.name)),
                      h(
                        'span',
                        { className: 'nai-s-artist-name' },
                        h(
                          'span',
                          { className: 'nai-s-artlist-row1' },
                          h('b', null, row.name),
                          row.folderName && !favoritesView ? h('span', { className: 'nai-s-arttag-mini' }, `★ ${row.folderName}`) : null,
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
                    !selecting && onGenerateCover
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
                      : null
                  )
                })
              )
  )
}

module.exports = { ArtistGallery }
