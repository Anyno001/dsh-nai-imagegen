/**
 * dsh-nai-imagegen — strict numeric parsing helpers.
 *
 * JavaScript's `Number(null)`, `Number('')`, `Number('   ')` and `Number(false)`
 * all evaluate to `0` (and `Number(true)` evaluates to `1`). Across option
 * parsers, UC preset indices, artist IDs and coordinate fields, treating empty
 * or missing values as `0` silently selects index 0 (e.g. UC preset `heavy`,
 * archive artist `#0`, or top-left coordinate `0`).
 *
 * Every optional numeric coercion in the plugin goes through these helpers so
 * missing/blank/boolean inputs cleanly become `null` (or the caller's fallback).
 */

/**
 * Parse a finite number while rejecting `null`, `undefined`, booleans and
 * empty/whitespace strings.
 *
 * @param value - raw incoming value.
 * @returns finite number, or `null` when absent/invalid.
 */
export function optionalNumber(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return null
  if (typeof value === 'string' && value.trim() === '') return null
  if (typeof value === 'symbol' || typeof value === 'object') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Parse a finite integer while rejecting `null`, `undefined`, booleans and
 * empty/whitespace strings.
 *
 * @param value - raw incoming value.
 * @returns finite integer, or `null` when absent/invalid.
 */
export function optionalInt(value) {
  const n = optionalNumber(value)
  return n !== null && Number.isInteger(n) ? n : null
}

/**
 * Parse a finite number with a fallback.
 *
 * @param value - raw incoming value.
 * @param fallback - returned when `value` is absent or non-numeric.
 * @returns finite number or `fallback`.
 */
export function finiteNumber(value, fallback) {
  const n = optionalNumber(value)
  return n === null ? fallback : n
}

/**
 * Parse a non-negative integer ID (e.g. artist IDs).
 *
 * @param value - raw incoming id.
 * @returns non-negative integer, or `null`.
 */
export function nonNegativeInt(value) {
  const n = optionalInt(value)
  return n !== null && n >= 0 ? n : null
}
