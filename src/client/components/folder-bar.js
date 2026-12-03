const React = require('react')

const h = React.createElement

/**
 * Reusable virtual folder / favorites collection bar for Gallery and Artists.
 *
 * When `favoritesMode === true`, renders as a dedicated Favorites Collection bar:
 *   - First chip is `★ 全部收藏` (`__favorites__`), no `未分类` chip
 *   - Built-in default folder (`builtin === true`) hides the delete (`×`) button
 */
function FolderBar({
  folders = [],
  active = '',
  favoritesMode = false,
  totalCount = null,
  onSelect,
  onSaveFolder,
  onDeleteFolder,
  confirmKey = '',
  confirmThen,
  busy = false,
  t = (k) => k
}) {
  const [editing, setEditing] = React.useState(null) // null | { id?, name }
  const allKey = favoritesMode ? '__favorites__' : ''
  const current = folders.find((f) => f.id === active) ?? null

  const submit = async (event) => {
    event.preventDefault()
    const name = String(editing?.name ?? '').trim()
    if (name === '') return
    await onSaveFolder({ ...(editing.id ? { id: editing.id } : {}), name })
    setEditing(null)
  }

  return h(
    'div',
    { className: 'nai-s-folderbar' },
    h(
      'div',
      { className: 'nai-s-chips', role: 'group', 'aria-label': t('folderBarLabel') },
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-chip',
          'aria-pressed': active === allKey ? 'true' : 'false',
          onClick: () => onSelect(allKey)
        },
        favoritesMode ? `★ ${t('favAllCollections')}` : t('folderAll'),
        favoritesMode && totalCount !== null ? h('span', { className: 'nai-s-chip-n' }, String(totalCount)) : null
      ),
      !favoritesMode && folders.length > 0
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-chip',
              'aria-pressed': active === '__unfiled__' ? 'true' : 'false',
              onClick: () => onSelect('__unfiled__')
            },
            t('folderUnfiled')
          )
        : null,
      folders.map((folder) =>
        h(
          'button',
          {
            key: folder.id,
            type: 'button',
            className: 'nai-s-chip',
            'aria-pressed': active === folder.id ? 'true' : 'false',
            onClick: () => onSelect(folder.id)
          },
          `${folder.builtin ? '★' : '📁'} ${folder.name}`,
          h('span', { className: 'nai-s-chip-n' }, String(folder.count ?? 0))
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-chip nai-s-chip-add',
          disabled: busy,
          title: t('favFolderNew'),
          onClick: () => setEditing(editing && !editing.id ? null : { name: '' })
        },
        `＋ ${t('favFolderNewShort')}`
      ),
      current !== null
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              disabled: busy,
              title: t('folderRename'),
              onClick: () => setEditing({ id: current.id, name: current.name })
            },
            '✎'
          )
        : null,
      current !== null && !current.builtin
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              disabled: busy,
              title: t('folderDelete'),
              onClick: () => confirmThen(`folder:${current.id}`, () => onDeleteFolder(current.id))
            },
            confirmKey === `folder:${current.id}` ? t('sideConfirmDelete') : '×'
          )
        : null
    ),
    editing !== null
      ? h(
          'form',
          { className: 'nai-s-row', style: { marginTop: 6 }, onSubmit: submit },
          h('input', {
            className: 'nai-s-in',
            style: { flex: 1, width: 'auto' },
            autoFocus: true,
            placeholder: t('favFolderNamePh'),
            value: editing.name,
            onChange: (event) => setEditing({ ...editing, name: event.target.value })
          }),
          h(
            'button',
            { type: 'submit', className: 'nai-s-btn', 'data-kind': 'primary', 'data-size': 's', disabled: busy || editing.name.trim() === '' },
            t('save')
          ),
          h(
            'button',
            { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: () => setEditing(null) },
            t('sideCancel')
          )
        )
      : null
  )
}

/**
 * Compact modal prompting which Favorites Collection folder to save an artist string
 * or gallery image (or batch selection) into, with 1-click default folder, custom folders,
 * inline quick-create, and uncollect option.
 */
function CollectionPickerModal({
  target = null,
  folders = [],
  busy = false,
  onPickFolder,
  onCreateAndPick,
  onClose,
  t = (k) => k
}) {
  const [newName, setNewName] = React.useState('')

  React.useEffect(() => {
    setNewName('')
    if (!target) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose && onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, onClose])

  if (!target) return null

  const currentId = String(target.currentFolderId ?? '')
  const submitNew = async (event) => {
    event.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed || !onCreateAndPick) return
    await onCreateAndPick(trimmed)
    setNewName('')
  }

  return h(
    'div',
    {
      className: 'nai-s-modal-backdrop',
      onPointerDown: (event) => {
        if (event.target === event.currentTarget && onClose) onClose()
      }
    },
    h(
      'div',
      { className: 'nai-s-modal nai-s-colmodal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('favPickTitle') },
      h(
        'div',
        { className: 'nai-s-modal-head' },
        h(
          'div',
          { style: { flex: 1, minWidth: 0 } },
          h('strong', { style: { display: 'block', fontSize: 13.5 } }, t('favPickTitle')),
          target.title
            ? h('span', { className: 'nai-s-hint', style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, target.title)
            : null
        ),
        h(
          'button',
          { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: onClose },
          '✕'
        )
      ),
      h(
        'div',
        { className: 'nai-s-colmodal-list' },
        folders.map((folder) => {
          const isCurrent = currentId !== '' && currentId === folder.id
          return h(
            'button',
            {
              key: folder.id,
              type: 'button',
              className: 'nai-s-colmodal-item',
              'data-active': isCurrent ? '1' : undefined,
              disabled: busy,
              onClick: () => onPickFolder && onPickFolder(folder.id)
            },
            h('span', { className: 'nai-s-colmodal-ico' }, folder.builtin ? '★' : '📁'),
            h('span', { className: 'nai-s-colmodal-name' }, folder.name),
            isCurrent ? h('span', { className: 'nai-s-colmodal-cur' }, `✓ ${t('favCurrentFolder')}`) : null,
            h('span', { className: 'nai-s-mono nai-s-colmodal-cnt' }, String(folder.count ?? 0))
          )
        })
      ),
      h(
        'form',
        { className: 'nai-s-colmodal-new', onSubmit: submitNew },
        h('input', {
          className: 'nai-s-in',
          style: { flex: 1, width: 'auto' },
          placeholder: t('favNewAndSavePh'),
          value: newName,
          onChange: (event) => setNewName(event.target.value)
        }),
        h(
          'button',
          { type: 'submit', className: 'nai-s-btn', 'data-kind': 'primary', 'data-size': 's', disabled: busy || newName.trim() === '' },
          t('favNewAndSaveBtn')
        )
      ),
      currentId !== ''
        ? h(
            'div',
            { className: 'nai-s-colmodal-foot' },
            h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'data-kind': 'danger',
                'data-size': 's',
                disabled: busy,
                onClick: () => onPickFolder && onPickFolder('')
              },
              t('favRemoveBtn')
            )
          )
        : null
    )
  )
}

module.exports = { FolderBar, CollectionPickerModal }
