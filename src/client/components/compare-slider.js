/**
 * Interactive Before / After comparison slider for Edit tab results
 * (img2img, inpaint, Director tools).
 */
const React = require('react')
const h = React.createElement

function CompareSlider({ beforeSrc, afterSrc, beforeLabel, afterLabel, onOpenViewer, onDismiss, t }) {
  const [pos, setPos] = React.useState(50)
  const stageRef = React.useRef(null)
  const draggingRef = React.useRef(false)

  if (!beforeSrc || !afterSrc) return null

  const updateFromClientX = (clientX) => {
    const node = stageRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    if (!(rect.width > 0)) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    setPos(Math.round(Math.min(100, Math.max(0, pct))))
  }

  return h(
    'div',
    { className: 'nai-s-compare' },
    h(
      'div',
      { className: 'nai-s-compare-head' },
      h('strong', null, t('compareTitle')),
      h('span', { className: 'nai-s-mono nai-s-hint' }, `${pos}%`),
      h('span', { className: 'nai-s-sp' }),
      onOpenViewer
        ? h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: onOpenViewer }, t('compareOpen'))
        : null,
      onDismiss
        ? h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: onDismiss }, '×')
        : null
    ),
    h(
      'div',
      {
        ref: stageRef,
        className: 'nai-s-compare-stage',
        tabIndex: 0,
        role: 'slider',
        'aria-label': t('compareTitle'),
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': pos,
        onPointerDown: (event) => {
          draggingRef.current = true
          event.currentTarget.setPointerCapture?.(event.pointerId)
          updateFromClientX(event.clientX)
        },
        onPointerMove: (event) => {
          if (draggingRef.current) updateFromClientX(event.clientX)
        },
        onPointerUp: () => {
          draggingRef.current = false
        },
        onPointerCancel: () => {
          draggingRef.current = false
        },
        onKeyDown: (event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            setPos((p) => Math.max(0, p - 5))
          } else if (event.key === 'ArrowRight') {
            event.preventDefault()
            setPos((p) => Math.min(100, p + 5))
          }
        }
      },
      h('img', { className: 'nai-s-compare-img', src: afterSrc, alt: afterLabel || 'After', draggable: false }),
      h(
        'div',
        { className: 'nai-s-compare-clip', style: { clipPath: `inset(0 ${100 - pos}% 0 0)` } },
        h('img', { className: 'nai-s-compare-img', src: beforeSrc, alt: beforeLabel || 'Before', draggable: false })
      ),
      h(
        'div',
        { className: 'nai-s-compare-divider', style: { left: `${pos}%` } },
        h('span', { className: 'nai-s-compare-handle' }, '↔')
      ),
      h('span', { className: 'nai-s-compare-tag', 'data-side': 'before' }, beforeLabel || t('compareBefore')),
      h('span', { className: 'nai-s-compare-tag', 'data-side': 'after' }, afterLabel || t('compareAfter'))
    )
  )
}

module.exports = { CompareSlider }
