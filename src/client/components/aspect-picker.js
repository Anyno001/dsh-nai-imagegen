const React = require('react')

const h = React.createElement

/**
 * Visual proportional aspect-ratio icon buttons (Portrait 2:3 / Landscape 3:2 / Square 1:1).
 *
 * Renders crisp proportional SVG frames so users can identify and switch
 * orientation at a glance instead of reading a plain text bar.
 */
const PRESETS = [
  {
    key: 'portrait',
    labelKey: 'sidePortrait',
    ratio: '2:3',
    width: 832,
    height: 1216,
    rect: { x: 5, y: 2, width: 14, height: 20, rx: 2.2 }
  },
  {
    key: 'landscape',
    labelKey: 'sideLandscape',
    ratio: '3:2',
    width: 1216,
    height: 832,
    rect: { x: 2, y: 5, width: 20, height: 14, rx: 2.2 }
  },
  {
    key: 'square',
    labelKey: 'sideSquare',
    ratio: '1:1',
    width: 1024,
    height: 1024,
    rect: { x: 3.5, y: 3.5, width: 17, height: 17, rx: 2.2 }
  }
]

function AspectRatioPicker({ width, height, onPick, compact = false, t }) {
  const curW = Number(width)
  const curH = Number(height)

  return h(
    'div',
    {
      className: compact ? 'nai-s-ratios nai-s-ratios-compact' : 'nai-s-ratios',
      role: 'group',
      'aria-label': t('aspectRatioLabel')
    },
    PRESETS.map((item) => {
      const active = curW === item.width && curH === item.height
      return h(
        'button',
        {
          key: item.key,
          type: 'button',
          className: 'nai-s-ratio-btn',
          'aria-pressed': active ? 'true' : 'false',
          title: `${t(item.labelKey)} ${item.width}×${item.height} (${item.ratio})`,
          onClick: () => onPick(item.width, item.height)
        },
        h(
          'span',
          { className: 'nai-s-ratio-icon', 'aria-hidden': 'true' },
          h(
            'svg',
            { viewBox: '0 0 24 24', width: compact ? 18 : 22, height: compact ? 18 : 22, fill: 'none' },
            h('rect', {
              x: item.rect.x,
              y: item.rect.y,
              width: item.rect.width,
              height: item.rect.height,
              rx: item.rect.rx,
              stroke: 'currentColor',
              strokeWidth: active ? 1.8 : 1.4,
              fill: active ? 'currentColor' : 'none',
              fillOpacity: active ? 0.14 : 0
            })
          )
        ),
        h(
          'span',
          { className: 'nai-s-ratio-meta' },
          h(
            'span',
            { className: 'nai-s-ratio-title' },
            t(item.labelKey),
            h('span', { className: 'nai-s-ratio-tag nai-s-mono' }, item.ratio)
          ),
          h('span', { className: 'nai-s-ratio-dim nai-s-mono' }, `${item.width}×${item.height}`)
        )
      )
    })
  )
}

module.exports = { AspectRatioPicker }
