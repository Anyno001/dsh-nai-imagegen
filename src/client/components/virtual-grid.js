/**
 * Lightweight zero-dependency windowed grid for large Gallery / Artist lists.
 *
 * Renders all items directly when `items.length <= threshold` (default 80),
 * and switches automatically to viewport-windowed row rendering for large sets
 * so 500+ gallery thumbnails or 1000+ artist cards stay 60fps.
 */
const React = require('react')
const h = React.createElement

function VirtualGrid({
  items,
  minItemWidth = 108,
  rowHeight = 160,
  gap = 8,
  overscan = 2,
  threshold = 80,
  maxHeight = 560,
  className = '',
  renderItem
}) {
  const list = Array.isArray(items) ? items : []
  const boxRef = React.useRef(null)
  const [boxWidth, setBoxWidth] = React.useState(0)
  const [scrollTop, setScrollTop] = React.useState(0)

  React.useEffect(() => {
    const node = boxRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const update = () => setBoxWidth(node.clientWidth || 0)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // Small lists or SSR/test environments render directly with zero virtualization overhead.
  if (list.length <= threshold || boxWidth <= 0) {
    return h(
      'div',
      {
        ref: boxRef,
        className: `nai-s-vgrid ${className}`.trim(),
        style: { gridTemplateColumns: `repeat(auto-fill, minmax(${minItemWidth}px, 1fr))`, gap }
      },
      list.map((item, idx) => renderItem(item, idx))
    )
  }

  const cols = Math.max(1, Math.floor((boxWidth + gap) / (minItemWidth + gap)))
  const stride = rowHeight + gap
  const totalRows = Math.ceil(list.length / cols)
  const totalHeight = Math.max(rowHeight, totalRows * stride - gap)
  const viewportHeight = Math.min(maxHeight, totalHeight)

  const startRow = Math.max(0, Math.floor(scrollTop / stride) - overscan)
  const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + viewportHeight) / stride) + overscan)
  const startIdx = startRow * cols
  const endIdx = Math.min(list.length, (endRow + 1) * cols)
  const visible = list.slice(startIdx, endIdx)

  return h(
    'div',
    {
      ref: boxRef,
      className: `nai-s-vgrid-scroll ${className}`.trim(),
      style: { maxHeight, overflowY: 'auto', position: 'relative' },
      onScroll: (event) => setScrollTop(event.currentTarget.scrollTop)
    },
    h(
      'div',
      { style: { height: totalHeight, position: 'relative' } },
      h(
        'div',
        {
          className: 'nai-s-vgrid',
          style: {
            position: 'absolute',
            top: startRow * stride,
            left: 0,
            right: 0,
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap
          }
        },
        visible.map((item, offset) => renderItem(item, startIdx + offset))
      )
    )
  )
}

module.exports = { VirtualGrid }
