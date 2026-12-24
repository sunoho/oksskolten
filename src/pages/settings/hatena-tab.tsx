import { HatenaSettings } from '../../components/settings/hatena-settings'
import { HatenaMuteSettings } from '../../components/settings/hatena-mute-settings'
import { Separator } from '@/components/ui/separator'

export function HatenaTab() {
  return (
    <>
      <HatenaSettings />
      <Separator />
      <HatenaMuteSettings />
    </>
  )
}
