/**
 * Live prompt token inspector + ±0.1 weight adjustment controls.
 */
const React = require('react')
const h = React.createElement
const { parsePromptTokens } = require('../utils/prompt-weights.js')

function PromptTokenBar({ text, onBumpWeight, t }) {
  const parsed = React.useMemo(() => parsePromptTokens(text), [text])
  const weightedTokens = parsed.tokens.filter((tok) => tok.kind !== 'plain').slice(0, 12)

  return h(
    'div',
    { className: 'nai-s-tokenbar' },
    h(
      'div',
      { className: 'nai-s-tokenbar-row' },
      h('span', { className: 'nai-s-mono nai-s-hint' }, `${parsed.count} ${t('promptTagsCount')}${parsed.weighted > 0 ? ` · ${parsed.weighted} ${t('promptWeightedCount')}` : ''}`),
      h('span', { className: 'nai-s-sp' }),
      h(
        'div',
        { className: 'nai-s-tokenbar-acts', title: t('promptWeightHint') },
        h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: () => onBumpWeight(-0.1) }, '−0.1'),
        h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: () => onBumpWeight(0.1) }, '+0.1'),
        h('span', { className: 'nai-s-kbd', style: { marginLeft: 2 } }, 'Ctrl+↑↓')
      )
    ),
    weightedTokens.length > 0
      ? h(
          'div',
          { className: 'nai-s-tokenbar-pills' },
          weightedTokens.map((tok, i) =>
            h(
              'span',
              {
                key: `${i}:${tok.raw}`,
                className: 'nai-s-wchip nai-s-mono',
                'data-kind': tok.kind,
                'data-neg': tok.weight !== null && tok.weight < 1 ? '1' : undefined,
                title: tok.raw
              },
              tok.weight !== null ? `${tok.weight}× ` : tok.kind === 'boost' ? '+ ' : tok.kind === 'damp' ? '− ' : '',
              tok.label
            )
          )
        )
      : null
  )
}

module.exports = { PromptTokenBar }
