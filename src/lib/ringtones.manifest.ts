import checksumManifest from '../../public/ringtones/manifest.json'

export interface RingtonePreset {
  id: string
  name: string
  category: 'iPhone' | 'Samsung' | 'Redmi' | 'Nokia' | 'Musical' | 'System'
  asset: string
  sha256: string
  bytes: number
  original: boolean
  loopable: true
}

export const RINGTONE_CHECKSUMS: Record<string, string> = Object.fromEntries(
  (checksumManifest as Array<{ id: string; sha256: string }>).map((item) => [item.id, item.sha256]),
)

export const RINGTONE_MANIFEST: RingtonePreset[] = [
  { id: 'iphone_opening', name: 'iPhone Opening', category: 'iPhone', asset: '/ringtones/iphone_opening.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'iphone_reflection', name: 'iPhone Reflection', category: 'iPhone', asset: '/ringtones/iphone_reflection.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'iphone_marquee', name: 'iPhone Marquee', category: 'iPhone', asset: '/ringtones/iphone_marquee.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'iphone_radar', name: 'iPhone Radar', category: 'iPhone', asset: '/ringtones/iphone_radar.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'iphone_beacon', name: 'iPhone Beacon', category: 'iPhone', asset: '/ringtones/iphone_beacon.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'iphone_silk', name: 'iPhone Silk', category: 'iPhone', asset: '/ringtones/iphone_silk.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'samsung_over_the_horizon', name: 'Samsung Over the Horizon', category: 'Samsung', asset: '/ringtones/samsung_over_the_horizon.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'samsung_morning_flower', name: 'Samsung Morning Flower', category: 'Samsung', asset: '/ringtones/samsung_morning_flower.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'samsung_horizon_bells', name: 'Samsung Horizon Bells', category: 'Samsung', asset: '/ringtones/samsung_horizon_bells.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'samsung_serenity', name: 'Samsung Serenity', category: 'Samsung', asset: '/ringtones/samsung_serenity.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'redmi_mi_remix', name: 'Redmi Mi Remix', category: 'Redmi', asset: '/ringtones/redmi_mi_remix.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'redmi_mi_jazz', name: 'Redmi Mi Jazz', category: 'Redmi', asset: '/ringtones/redmi_mi_jazz.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'redmi_mi_electronic', name: 'Redmi Mi Electronic', category: 'Redmi', asset: '/ringtones/redmi_mi_electronic.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'redmi_dawn', name: 'Redmi Dawn', category: 'Redmi', asset: '/ringtones/redmi_dawn.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'nokia_tune_classic', name: 'Nokia Tune Classic', category: 'Nokia', asset: '/ringtones/nokia_tune_classic.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'nokia_pulse', name: 'Nokia Pulse', category: 'Nokia', asset: '/ringtones/nokia_pulse.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'nokia_aria', name: 'Nokia Aria', category: 'Nokia', asset: '/ringtones/nokia_aria.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'nokia_horizon', name: 'Nokia Horizon', category: 'Nokia', asset: '/ringtones/nokia_horizon.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'electronic_dance', name: 'Electronic Dance', category: 'Musical', asset: '/ringtones/electronic_dance.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'elegant', name: 'Elegant', category: 'Musical', asset: '/ringtones/elegant.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'fixed_telephone', name: 'Fixed Telephone', category: 'Musical', asset: '/ringtones/fixed_telephone.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'interstellar', name: 'Interstellar', category: 'Musical', asset: '/ringtones/interstellar.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'kalimba', name: 'Kalimba', category: 'Musical', asset: '/ringtones/kalimba.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'ukulele', name: 'Ukulele', category: 'Musical', asset: '/ringtones/ukulele.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'vigorous', name: 'Vigorous', category: 'Musical', asset: '/ringtones/vigorous.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'praise', name: 'Praise', category: 'Musical', asset: '/ringtones/praise.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'opening', name: 'Opening', category: 'Musical', asset: '/ringtones/opening.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'beacon', name: 'Beacon', category: 'Musical', asset: '/ringtones/beacon.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'by_the_seaside', name: 'By the Seaside', category: 'Musical', asset: '/ringtones/by_the_seaside.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'silk', name: 'Silk', category: 'Musical', asset: '/ringtones/silk.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'harp', name: 'Harp', category: 'Musical', asset: '/ringtones/harp.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'piano_riff', name: 'Piano Riff', category: 'Musical', asset: '/ringtones/piano_riff.wav', sha256: '', bytes: 0, original: true, loopable: true },
  { id: 'system_default', name: 'Device Default', category: 'System', asset: '', sha256: '', bytes: 0, original: false, loopable: true },
]
