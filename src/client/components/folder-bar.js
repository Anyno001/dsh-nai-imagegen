const React = require('react')

const h = React.createElement

/**
 * Reusable virtual folder filter & management bar for Gallery and Artists.
 *
 * Props:
 *   folders        - [{ id, name, count }]
 *   active         - '' (all) | '__unfiled__' | folderId
 *   onSelect       - (folderId) => void
 *   onSaveFolder   - ({ id?, name }) => Promise<void>
 *   onDeleteFolder - (id) => Promise<void>
 *   confirmKey     - string
 *   confirmThen    - (key, fn) => void
 *   busy           - boolean
 *   t              - i18n lookup
 */
function FolderBar({
  folders = [],
  active = '',
  onSelect,
  onSaveFolder,
  onDeleteFolder,
  confirmKey = '',
  confirmThen,
  busy = false,
  t
}) {
  const [editing, setEditing] = React.useState(null) // null | { id?, name }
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
          'aria-pressed': active === '' ? 'true' : 'false',
          onClick: () => onSelect('')
        },
        t('folderAll')
      ),
      folders.length > 0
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
          `📁 ${folder.name}`,
          h('span', { className: 'nai-s-chip-n' }, String(folder.count ?? 0))
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-chip nai-s-chip-add',
          disabled: busy,
          title: t('folderNew'),
          onClick: () => setEditing(editing && !editing.id ? null : { name: '' })
        },
        `＋ ${t('folderNewShort')}`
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
      current !== null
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
            placeholder: t('folderNamePh'),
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

module.exports = { FolderBar }
