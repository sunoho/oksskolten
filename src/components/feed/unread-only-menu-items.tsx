import { Eye, EyeOff } from 'lucide-react'
import { useAppLayout } from '../../app'
import { useI18n } from '../../lib/i18n'
import { ContextMenuItem } from '../ui/context-menu'

/**
 * Context menu entries that switch the "show only unread" setting on the spot.
 * The entry matching the current state is disabled.
 */
export function UnreadOnlyMenuItems() {
  const { t } = useI18n()
  const { settings } = useAppLayout()
  const isOn = settings.categoryUnreadOnly === 'on'

  return (
    <>
      <ContextMenuItem onSelect={() => settings.setCategoryUnreadOnly('off')} disabled={!isOn}>
        <Eye size={16} strokeWidth={1.5} />
        {t('menu.showUnread')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => settings.setCategoryUnreadOnly('on')} disabled={isOn}>
        <EyeOff size={16} strokeWidth={1.5} />
        {t('menu.hideUnread')}
      </ContextMenuItem>
    </>
  )
}
