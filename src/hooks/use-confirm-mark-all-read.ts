import { createLocalStorageHook } from './create-local-storage-hook'

export type ConfirmMarkAllRead = 'on' | 'off'

const useHook = createLocalStorageHook<ConfirmMarkAllRead>('confirm-mark-all-read', 'on', ['on', 'off'])

export function useConfirmMarkAllRead() {
  const [confirmMarkAllRead, setConfirmMarkAllRead] = useHook()
  return { confirmMarkAllRead, setConfirmMarkAllRead }
}
