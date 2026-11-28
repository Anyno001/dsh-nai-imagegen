/**
 * Non-blocking Toast notification stack aligned with DESIGN.md.
 */
const React = require('react')
const h = React.createElement

function ToastStack({ toasts, onDismiss }) {
  if (!Array.isArray(toasts) || toasts.length === 0) return null
  return h(
    'div',
    { className: 'nai-s-toasts', role: 'region', 'aria-live': 'polite' },
    toasts.map((item) =>
      h(
        'div',
        { key: item.id, className: 'nai-s-toast', 'data-tone': item.tone || 'ok' },
        h('span', { className: 'nai-s-dot', 'data-ok': item.tone === 'bad' ? '0' : item.tone === 'warn' ? 'w' : '1' }),
        h('span', { className: 'nai-s-toast-msg' }, item.text),
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-toast-x',
            'aria-label': '×',
            onClick: () => onDismiss(item.id)
          },
          '×'
        )
      )
    )
  )
}

module.exports = { ToastStack }
