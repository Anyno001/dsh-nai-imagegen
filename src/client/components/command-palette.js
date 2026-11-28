/**
 * Desktop Command Palette (`Ctrl+K` / `Cmd+K`) for rapid switching across
 * tabs, artists, models, characters, and core studio actions.
 */
const React = require('react')
const h = React.createElement

function CommandPalette({ open, onClose, commands, t }) {
  const [query, setQuery] = React.useState('')
  const [activeIndex, setActiveIndex] = React.useState(0)
  const inputRef = React.useRef(null)

  React.useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const id = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(id)
  }, [open])

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = Array.isArray(commands) ? commands : []
    if (q === '') return list.slice(0, 40)
    const terms = q.split(/\s+/).filter(Boolean)
    return list
      .filter((cmd) => {
        const hay = `${cmd.title} ${cmd.group ?? ''} ${cmd.hint ?? ''} ${cmd.keywords ?? ''}`.toLowerCase()
        return terms.every((term) => hay.includes(term))
      })
      .slice(0, 40)
  }, [commands, query])

  React.useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(Math.max(0, filtered.length - 1))
  }, [filtered.length, activeIndex])

  if (!open) return null

  const runItem = (item) => {
    if (!item || typeof item.run !== 'function') return
    onClose()
    item.run()
  }

  return h(
    'div',
    {
      className: 'nai-s nai-s-cmdk-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('cmdPaletteTitle'),
      onMouseDown: (event) => {
        if (event.target === event.currentTarget) onClose()
      }
    },
    h(
      'div',
      {
        className: 'nai-s-cmdk',
        onKeyDown: (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            setActiveIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length))
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActiveIndex((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length))
          } else if (event.key === 'Enter') {
            event.preventDefault()
            if (filtered[activeIndex]) runItem(filtered[activeIndex])
          }
        }
      },
      h(
        'div',
        { className: 'nai-s-cmdk-head' },
        h('input', {
          ref: inputRef,
          className: 'nai-s-cmdk-input',
          placeholder: t('cmdPalettePh'),
          value: query,
          onChange: (event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
          }
        }),
        h('kbd', { className: 'nai-s-kbd' }, 'Esc')
      ),
      h(
        'div',
        { className: 'nai-s-cmdk-list', role: 'listbox' },
        filtered.length === 0
          ? h('div', { className: 'nai-s-cmdk-empty' }, t('cmdPaletteEmpty'))
          : filtered.map((item, idx) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  role: 'option',
                  className: 'nai-s-cmdk-item',
                  'aria-selected': idx === activeIndex ? 'true' : 'false',
                  onMouseEnter: () => setActiveIndex(idx),
                  onClick: () => runItem(item)
                },
                h('span', { className: 'nai-s-cmdk-group' }, item.group || ''),
                h('span', { className: 'nai-s-cmdk-title' }, item.title),
                item.hint ? h('span', { className: 'nai-s-cmdk-hint nai-s-mono' }, item.hint) : null
              )
            )
      ),
      h(
        'div',
        { className: 'nai-s-cmdk-foot' },
        h('span', null, '↑↓'),
        h('span', null, t('cmdPaletteNav')),
        h('span', null, '↵'),
        h('span', null, t('cmdPaletteRun')),
        h('span', { className: 'nai-s-sp' }),
        h('span', { className: 'nai-s-mono' }, 'Ctrl+K')
      )
    )
  )
}

module.exports = { CommandPalette }
