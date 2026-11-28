/**
 * Floating modal image viewer with keyboard navigation, zoom & pan,
 * filmstrip, metadata inspection, download, load-back, and two-click delete.
 */
const { api } = require('../api.js')
const { IMG_ATTR, copyTextToClipboard } = require('./image-menu.js')

let activeViewerClose = null

function openWbViewer(options) {
  if (typeof document === 'undefined') return
  const t = options.t
  const entries = (options.entries ?? []).filter((entry) => entry && entry.src)
  if (entries.length === 0) return
  let index = Math.min(entries.length - 1, Math.max(0, Number(options.index) || 0))
  const opener = document.activeElement
  if (typeof activeViewerClose === 'function') activeViewerClose(true)
  document.querySelector('[data-nai-viewer]')?.remove()
  let removeArmTimer = null

  let zoom = 1
  const pan = { x: 0, y: 0 }
  let meta = null

  const root = document.createElement('div')
  root.className = 'nai-s nai-s-viewer'
  root.setAttribute('data-nai-viewer', '1')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', t('sideViewer'))

  const panel = document.createElement('div')
  panel.className = 'nai-s-viewer-panel'

  const head = document.createElement('div')
  head.className = 'nai-s-viewer-head'
  const headText = document.createElement('div')
  headText.className = 'nai-s-viewer-headtext'
  const name = document.createElement('div')
  name.className = 'nai-s-viewer-name'
  const detail = document.createElement('div')
  detail.className = 'nai-s-viewer-detail nai-s-mono'
  headText.append(name, detail)
  head.append(headText)

  const stage = document.createElement('div')
  stage.className = 'nai-s-viewer-stage'
  const frame = document.createElement('div')
  frame.className = 'nai-s-viewer-frame'
  const img = document.createElement('img')
  img.alt = ''
  img.draggable = false
  img.setAttribute(IMG_ATTR, '1')
  img.setAttribute('data-nai-kind', 'gallery')
  frame.append(img)
  stage.append(frame)

  const prev = document.createElement('button')
  prev.type = 'button'
  prev.className = 'nai-s-viewer-nav'
  prev.dataset.dir = 'prev'
  prev.setAttribute('aria-label', t('sideViewerPrev'))
  prev.textContent = '‹'
  const next = prev.cloneNode()
  next.dataset.dir = 'next'
  next.setAttribute('aria-label', t('sideViewerNext'))
  next.textContent = '›'
  stage.append(prev, next)

  const strip = document.createElement('div')
  strip.className = 'nai-s-viewer-strip'
  strip.setAttribute('role', 'tablist')
  strip.setAttribute('aria-label', t('sideViewer'))

  const bar = document.createElement('div')
  bar.className = 'nai-s-viewer-bar'
  const acts = document.createElement('div')
  acts.className = 'nai-s-viewer-acts'
  bar.append(acts)

  const closeHere = document.createElement('button')
  closeHere.type = 'button'
  closeHere.className = 'nai-s-btn'
  closeHere.dataset.size = 's'
  closeHere.dataset.kind = 'danger'
  closeHere.textContent = t('i2iClose')
  closeHere.addEventListener('click', () => close())
  acts.append(closeHere)

  const button = (label, onClick, kind) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.className = 'nai-s-btn'
    node.dataset.size = 's'
    if (kind) node.dataset.kind = kind
    node.textContent = label
    node.addEventListener('click', onClick)
    return node
  }
  const flash = (node, text) => {
    const old = node.textContent
    node.textContent = text
    setTimeout(() => {
      if (node.isConnected) node.textContent = old
    }, 1400)
  }

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'nai-s-viewer-close'
  closeButton.setAttribute('aria-label', t('i2iClose'))
  closeButton.title = `${t('i2iClose')} (Esc)`
  closeButton.append(Object.assign(document.createElement('span'), { className: 'nai-s-viewer-close-x', textContent: '✕' }))
  closeButton.append(Object.assign(document.createElement('span'), { textContent: t('i2iClose') }))
  closeButton.addEventListener('click', () => close())
  head.append(closeButton)

  const download = button(t('sideViewerDownload'), async () => {
    const entry = entries[index]
    if (!entry) return
    try {
      const response = await fetch(entry.src)
      if (!response.ok) throw new Error(String(response.status))
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = entry.name || 'nai.png'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      flash(download, t('saved'))
    } catch {
      flash(download, t('failed'))
    }
  })
  download.setAttribute('aria-label', t('sideViewerDownload'))

  const copy = button(t('sideViewerCopy'), async () => {
    const text = String(meta?.request?.prompt ?? '')
    if (text === '') return flash(copy, t('sideViewerNoMeta'))
    try {
      await copyTextToClipboard(text)
      flash(copy, t('sideCopied'))
    } catch {
      flash(copy, t('failed'))
    }
  })
  const load = button(t('sideViewerLoad'), () => {
    if (meta === null) return flash(load, t('sideViewerNoMeta'))
    options.onLoad(meta, entries[index].name)
    close()
  })
  const edit = button(t('sideEditThis'), () => {
    options.onEdit(entries[index].name)
    close()
  })
  const cover =
    typeof options.onCover === 'function'
      ? button(t('sideViewerCover'), async () => {
          cover.disabled = true
          try {
            await options.onCover(entries[index].name)
            flash(cover, t('studioSaved'))
          } catch (error) {
            flash(cover, `${t('failed')}：${error.message}`)
          } finally {
            cover.disabled = false
          }
        })
      : null

  const resetRemoveArm = () => {
    if (removeArmTimer !== null) {
      clearTimeout(removeArmTimer)
      removeArmTimer = null
    }
    if (remove) {
      remove.dataset.armed = ''
      remove.textContent = t('sideDeleteRender')
    }
  }
  const remove =
    typeof options.onDelete === 'function'
      ? button(t('sideDeleteRender'), async () => {
          if (remove.dataset.armed !== '1') {
            remove.dataset.armed = '1'
            remove.textContent = t('sideConfirmDelete')
            if (removeArmTimer !== null) clearTimeout(removeArmTimer)
            removeArmTimer = setTimeout(() => {
              removeArmTimer = null
              if (remove.isConnected) {
                remove.dataset.armed = ''
                remove.textContent = t('sideDeleteRender')
              }
            }, 3500)
            return
          }
          const targetName = entries[index]?.name
          if (!targetName) return
          remove.disabled = true
          try {
            await options.onDelete(targetName)
            const at = entries.findIndex((entry) => entry.name === targetName)
            if (at >= 0) entries.splice(at, 1)
            if (entries.length === 0) return close()
            index = Math.min(index, entries.length - 1)
            resetRemoveArm()
            paint()
          } catch (error) {
            flash(remove, `${t('failed')}：${error.message}`)
          } finally {
            remove.disabled = false
          }
        }, 'danger')
      : null

  const zoomButton = button('1×', () => setZoom(zoom > 1 ? 1 : 2))
  zoomButton.setAttribute('aria-label', t('sideViewerZoom'))
  acts.append(...[download, copy, load, edit, cover, remove, zoomButton].filter(Boolean))

  panel.append(head, stage, strip, bar)
  root.append(panel)

  const applyZoom = () => {
    frame.style.transform = `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
    if (zoom > 1) stage.dataset.zoomed = '1'
    else delete stage.dataset.zoomed
    zoomButton.textContent = zoom > 1 ? `${zoom}×` : '1×'
  }
  const setZoom = (value) => {
    zoom = Math.min(4, Math.max(1, Number(value) || 1))
    if (zoom === 1) {
      pan.x = 0
      pan.y = 0
    }
    applyZoom()
  }
  const replay = (node, frames) => {
    node.style.animation = 'none'
    void node.offsetWidth
    node.style.animation = frames
  }

  const paintStrip = () => {
    strip.replaceChildren()
    if (entries.length < 2) {
      strip.hidden = true
      return
    }
    strip.hidden = false
    const from = Math.max(0, index - 6)
    const to = Math.min(entries.length, index + 7)
    for (let at = from; at < to; at += 1) {
      const entry = entries[at]
      const cell = document.createElement('button')
      cell.type = 'button'
      cell.className = 'nai-s-viewer-cell'
      cell.setAttribute('role', 'tab')
      cell.setAttribute('aria-selected', at === index ? 'true' : 'false')
      cell.title = entry.name
      const thumb = document.createElement('img')
      thumb.src = entry.src
      thumb.alt = ''
      thumb.loading = 'lazy'
      thumb.decoding = 'async'
      thumb.setAttribute(IMG_ATTR, '1')
      thumb.setAttribute('data-nai-kind', 'gallery')
      cell.append(thumb)
      cell.addEventListener('click', () => {
        if (at === index) return
        step(at - index)
      })
      strip.append(cell)
    }
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }

  const paint = (dir) => {
    resetRemoveArm()
    const entry = entries[index]
    const gallery = entry.kind === 'gallery'
    img.src = entry.src
    img.setAttribute('data-nai-name', entry.name)
    name.textContent = gallery ? `${index + 1} / ${entries.length} · ${entry.name}` : entry.name
    detail.textContent = gallery ? '' : t(`sideViewerKind${entry.kind === 'character' ? 'Character' : 'Artist'}`)
    meta = null
    prev.disabled = index === 0
    next.disabled = index === entries.length - 1
    copy.hidden = !gallery
    load.hidden = !gallery
    edit.hidden = !gallery
    if (cover) cover.hidden = !gallery
    if (remove) remove.hidden = !gallery
    setZoom(1)
    if (dir !== undefined) replay(frame, dir === 'next' ? 'nai-step-next .26s cubic-bezier(.16,1,.3,1) both' : 'nai-step-prev .26s cubic-bezier(.16,1,.3,1) both')
    paintStrip()
    if (!gallery) return
    const wanted = entry.name
    api(`/file-meta?name=${encodeURIComponent(entry.name)}`)
      .then((body) => {
        if (entries[index]?.name !== wanted) return
        meta = body
        const request = body?.request ?? {}
        const row = (body?.files ?? []).find((item) => item.name === wanted) ?? {}
        detail.textContent = [
          row.seed ? `seed ${row.seed}` : null,
          request.width && request.height ? `${request.width}×${request.height}` : row.size,
          request.steps ? `${request.steps} steps` : null,
          request.model,
          request.artist ? `${t('artist')} ${request.artist}` : null
        ]
          .filter(Boolean)
          .join(' · ')
      })
      .catch(() => {})
  }
  const step = (delta, absolute) => {
    const target = absolute === undefined ? index + delta : absolute
    if (target < 0 || target >= entries.length || target === index) return
    index = target
    paint(delta >= 0 ? 'next' : 'prev')
  }
  const onKey = (event) => {
    const key = event.key
    if (key === 'Escape') {
      event.preventDefault()
      close()
    } else if (key === 'ArrowLeft') {
      event.preventDefault()
      step(-1)
    } else if (key === 'ArrowRight') {
      event.preventDefault()
      step(1)
    } else if (key === 'Home') {
      event.preventDefault()
      step(-1, 0)
    } else if (key === 'End') {
      event.preventDefault()
      step(1, entries.length - 1)
    } else if (key === '+' || key === '=') {
      event.preventDefault()
      setZoom(zoom + 1)
    } else if (key === '-' || key === '_') {
      event.preventDefault()
      setZoom(zoom - 1)
    } else if (key === '0') {
      event.preventDefault()
      setZoom(1)
    }
  }
  let closed = false
  function close(immediate) {
    if (closed) return
    closed = true
    if (activeViewerClose === close) activeViewerClose = null
    resetRemoveArm()
    document.removeEventListener('keydown', onKey, true)
    if (immediate === true) {
      root.remove()
      return
    }
    root.classList.add('is-closing')
    const done = () => {
      root.remove()
      if (opener && typeof opener.focus === 'function') opener.focus()
    }
    setTimeout(done, 130)
  }
  activeViewerClose = close
  prev.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  stage.addEventListener('click', (event) => {
    if (event.target !== stage && event.target !== frame && event.target !== img) return
    setZoom(zoom > 1 ? 1 : 2)
  })
  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) close()
  })
  stage.addEventListener('pointermove', (event) => {
    if (zoom <= 1) return
    const rect = stage.getBoundingClientRect()
    const half = (zoom - 1) / 2
    pan.x = (0.5 - (event.clientX - rect.left) / rect.width) * rect.width * half * 2
    pan.y = (0.5 - (event.clientY - rect.top) / rect.height) * rect.height * half * 2
    applyZoom()
  })
  stage.addEventListener('pointerleave', () => {
    if (zoom <= 1) return
    pan.x = 0
    pan.y = 0
    applyZoom()
  })
  document.addEventListener('keydown', onKey, true)
  document.body.append(root)
  paint()
  applyZoom()
  requestAnimationFrame(() => root.classList.add('is-open'))
  closeButton.focus()
}

module.exports = {
  openWbViewer
}
