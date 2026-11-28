/**
 * NovelAI prompt token inspector & interactive weight adjuster (`Ctrl+ArrowUp/Down`).
 *
 * Understands NovelAI V4/V5 numeric weights (`1.2::tag::`, `-0.8::tag::`),
 * legacy brace/bracket emphasis (`{tag}`, `[tag]`), and `charN:` labels.
 */

/**
 * Parse a prompt into displayable tokens with weight metadata.
 * @param {string} text
 * @returns {{ tokens: Array<{ raw: string, label: string, weight: number | null, kind: 'weight'|'boost'|'damp'|'char'|'plain' }>, count: number, weighted: number }}
 */
function parsePromptTokens(text) {
  const source = String(text ?? '')
  if (source.trim() === '') return { tokens: [], count: 0, weighted: 0 }
  const parts = source
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const tokens = []
  let weighted = 0
  for (const raw of parts) {
    const wMatch = /^(-?\d+(?:\.\d+)?)::(.*?)::$/.exec(raw)
    if (wMatch !== null) {
      const weight = Number(wMatch[1])
      weighted += 1
      tokens.push({ raw, label: wMatch[2].trim() || raw, weight: Number.isFinite(weight) ? weight : null, kind: 'weight' })
      continue
    }
    if (/^char\d+\s*:/i.test(raw)) {
      tokens.push({ raw, label: raw, weight: null, kind: 'char' })
      continue
    }
    if (/^\{.+\}$/.test(raw)) {
      weighted += 1
      tokens.push({ raw, label: raw.replace(/^\{+|\}+$/g, '').trim() || raw, weight: null, kind: 'boost' })
      continue
    }
    if (/^\[.+\]$/.test(raw)) {
      weighted += 1
      tokens.push({ raw, label: raw.replace(/^\[+|\]+$/g, '').trim() || raw, weight: null, kind: 'damp' })
      continue
    }
    tokens.push({ raw, label: raw, weight: null, kind: 'plain' })
  }
  return { tokens, count: tokens.length, weighted }
}

/**
 * Find the comma/newline-delimited tag span around `cursor` when nothing is selected.
 */
function expandTagSpan(text, cursor) {
  let start = cursor
  let end = cursor
  while (start > 0 && text[start - 1] !== ',' && text[start - 1] !== '\n') start -= 1
  while (end < text.length && text[end] !== ',' && text[end] !== '\n') end += 1
  while (start < end && /\s/.test(text[start])) start += 1
  while (end > start && /\s/.test(text[end - 1])) end -= 1
  return { start, end }
}

/**
 * Adjust the NovelAI numeric weight (`1.2::tag::`) of the selected text (or tag under cursor).
 * When the weight lands on `1.0`, unwraps back to plain `tag`.
 *
 * @param {string} text
 * @param {number} selStart
 * @param {number} selEnd
 * @param {number} delta - e.g. `+0.1` or `-0.1`.
 * @returns {{ text: string, start: number, end: number } | null}
 */
function adjustSelectionWeight(text, selStart, selEnd, delta) {
  const source = String(text ?? '')
  let start = Number.isInteger(selStart) ? selStart : 0
  let end = Number.isInteger(selEnd) ? selEnd : start
  if (start === end) {
    const span = expandTagSpan(source, start)
    start = span.start
    end = span.end
  } else {
    while (start < end && /\s/.test(source[start])) start += 1
    while (end > start && /\s/.test(source[end - 1])) end -= 1
  }
  if (end <= start) return null

  const chunk = source.slice(start, end)
  const wMatch = /^(-?\d+(?:\.\d+)?)::(.*?)::$/.exec(chunk)
  const current = wMatch !== null ? Number(wMatch[1]) : 1
  const inner = wMatch !== null ? wMatch[2] : chunk
  const nextRaw = Math.round((current + delta) * 10) / 10
  const clamped = Math.max(-5, Math.min(5, nextRaw))
  // Format cleanly (e.g. 1.1, 0.9, -0.5) and unwrap at 1.0
  const replacement = Math.abs(clamped - 1) < 0.001
    ? inner
    : `${Number(clamped.toFixed(1))}::${inner}::`

  const nextText = `${source.slice(0, start)}${replacement}${source.slice(end)}`
  return { text: nextText, start, end: start + replacement.length }
}

module.exports = {
  parsePromptTokens,
  adjustSelectionWeight
}
