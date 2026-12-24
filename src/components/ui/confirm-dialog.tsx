import { useRef } from 'react'
import { useI18n } from '../../lib/i18n'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from './alert-dialog'

interface ConfirmDialogProps {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** Focus the confirm button when the dialog opens (default: the cancel button) */
  focusConfirm?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Left / Right arrow keys move between the dialog buttons (Enter / Space activate the focused one) */
function moveFocusWithArrows(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
  if (buttons.length < 2) return
  e.preventDefault()
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'ArrowRight' ? Math.min(i + 1, buttons.length - 1) : Math.max(i - 1, 0)
  buttons[i === -1 ? 0 : next].focus()
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel,
  danger = false,
  focusConfirm = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useI18n()
  const confirmRef = useRef<HTMLButtonElement>(null)

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onCancel() }}>
      <AlertDialogContent
        onKeyDown={moveFocusWithArrows}
        onOpenAutoFocus={focusConfirm ? (e) => { e.preventDefault(); confirmRef.current?.focus() } : undefined}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-base">{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {cancelLabel ?? t('confirm.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            ref={confirmRef}
            onClick={onConfirm}
            className={danger ? 'bg-error text-accent-text hover:opacity-80' : 'bg-accent text-accent-text hover:opacity-80'}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
