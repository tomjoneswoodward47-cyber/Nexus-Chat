// Placeholder ringtone catalog.
//
// Every preset below maps to a dedicated file path. Nothing here synthesizes,
// pitch-shifts or shares audio: the app just looks up the files you drop into
// `public/ringtones/` (and the mirrored native asset folders). Each entry tries
// its `.mp3` path first, then `.wav`, so either format works with no code
// changes. `status` starts as `placeholder` and is promoted to `ready` at
// runtime (see ./ringtonePlayer) once a matching file is detected.

export type RingtoneCategory = 'iPhone' | 'Samsung' | 'Redmi' | 'Nokia' | 'Musical'

export type RingtoneStatus = 'placeholder' | 'ready'

export interface RingtonePreset {
  /** Stable preference key persisted as `nexus.call.ringtone`. */
  id: string
  /** Human-readable display name. */
  label: string
  category: RingtoneCategory
  /** Candidate asset paths, tried in order (`.mp3` before `.wav`). */
  paths: string[]
  /** Rhythmic haptic pattern (millisecond pulses) paired to this ringtone. */
  vibratePattern: number[]
  /** `placeholder` until a matching `.mp3`/`.wav` file is detected at runtime. */
  status: RingtoneStatus
}

/** Folder that holds the drop-in ringtone files. */
export const RINGTONE_DIRECTORY = '/ringtones'

/** Lookup order for every preset: `.mp3` first, then `.wav`. */
export const RINGTONE_EXTENSIONS = ['mp3', 'wav'] as const

/** Builds the preferred `.mp3` + `.wav` lookup paths for a preset id. */
export function ringtonePaths(id: string): string[] {
  return RINGTONE_EXTENSIONS.map((extension) => `${RINGTONE_DIRECTORY}/${id}.${extension}`)
}

/** Base name of the fallback file played when the selected preset has no asset. */
export const DEFAULT_RINGTONE_BASENAME = 'default'

/** Fallback lookup paths: `/ringtones/default.mp3` then `/ringtones/default.wav`. */
export const DEFAULT_RINGTONE_PATHS = ringtonePaths(DEFAULT_RINGTONE_BASENAME)

/** Preset selected until the user chooses another one. */
export const DEFAULT_RINGTONE_ID = 'elegant'

/** Rhythmic pulse used when a preset does not define its own pattern. */
export const DEFAULT_VIBRATE_PATTERN = [0, 180, 120, 180, 520, 180, 120, 180, 620]

const VIBRATE = {
  steady: [0, 400, 200, 400, 200, 400, 200, 400],
  pulse: [0, 180, 120, 180, 520, 180, 120, 180, 620],
  heartbeat: [0, 120, 90, 120, 620, 120, 90, 120, 620],
  double: [0, 260, 110, 260, 480, 260, 110, 260, 480],
  ripple: [0, 300, 160, 300, 160, 300, 720],
  chime: [0, 90, 70, 90, 70, 90, 760],
}

export const RINGTONE_MANIFEST: RingtonePreset[] = [
  // iPhone-style
  { id: 'iphone_opening', label: 'iPhone Opening', category: 'iPhone', paths: ringtonePaths('iphone_opening'), vibratePattern: VIBRATE.pulse, status: 'placeholder' },
  { id: 'iphone_reflection', label: 'iPhone Reflection', category: 'iPhone', paths: ringtonePaths('iphone_reflection'), vibratePattern: VIBRATE.chime, status: 'placeholder' },
  { id: 'iphone_marquee', label: 'iPhone Marquee', category: 'iPhone', paths: ringtonePaths('iphone_marquee'), vibratePattern: VIBRATE.double, status: 'placeholder' },
  { id: 'iphone_radar', label: 'iPhone Radar', category: 'iPhone', paths: ringtonePaths('iphone_radar'), vibratePattern: VIBRATE.ripple, status: 'placeholder' },
  { id: 'iphone_beacon', label: 'iPhone Beacon', category: 'iPhone', paths: ringtonePaths('iphone_beacon'), vibratePattern: VIBRATE.heartbeat, status: 'placeholder' },
  { id: 'iphone_silk', label: 'iPhone Silk', category: 'iPhone', paths: ringtonePaths('iphone_silk'), vibratePattern: VIBRATE.steady, status: 'placeholder' },

  // Samsung-style
  { id: 'samsung_over_the_horizon', label: 'Samsung Over the Horizon', category: 'Samsung', paths: ringtonePaths('samsung_over_the_horizon'), vibratePattern: VIBRATE.heartbeat, status: 'placeholder' },
  { id: 'samsung_morning_flower', label: 'Samsung Morning Flower', category: 'Samsung', paths: ringtonePaths('samsung_morning_flower'), vibratePattern: VIBRATE.chime, status: 'placeholder' },
  { id: 'samsung_horizon_bells', label: 'Samsung Horizon Bells', category: 'Samsung', paths: ringtonePaths('samsung_horizon_bells'), vibratePattern: VIBRATE.ripple, status: 'placeholder' },
  { id: 'samsung_serenity', label: 'Samsung Serenity', category: 'Samsung', paths: ringtonePaths('samsung_serenity'), vibratePattern: VIBRATE.steady, status: 'placeholder' },

  // Redmi / Xiaomi-style
  { id: 'redmi_mi_remix', label: 'Redmi Mi Remix', category: 'Redmi', paths: ringtonePaths('redmi_mi_remix'), vibratePattern: VIBRATE.double, status: 'placeholder' },
  { id: 'redmi_mi_jazz', label: 'Redmi Mi Jazz', category: 'Redmi', paths: ringtonePaths('redmi_mi_jazz'), vibratePattern: VIBRATE.steady, status: 'placeholder' },
  { id: 'redmi_mi_electronic', label: 'Redmi Mi Electronic', category: 'Redmi', paths: ringtonePaths('redmi_mi_electronic'), vibratePattern: VIBRATE.pulse, status: 'placeholder' },
  { id: 'redmi_dawn', label: 'Redmi Dawn', category: 'Redmi', paths: ringtonePaths('redmi_dawn'), vibratePattern: VIBRATE.chime, status: 'placeholder' },

  // Nokia-style
  { id: 'nokia_tune_classic', label: 'Nokia Tune Classic', category: 'Nokia', paths: ringtonePaths('nokia_tune_classic'), vibratePattern: VIBRATE.pulse, status: 'placeholder' },
  { id: 'nokia_pulse', label: 'Nokia Pulse', category: 'Nokia', paths: ringtonePaths('nokia_pulse'), vibratePattern: VIBRATE.heartbeat, status: 'placeholder' },
  { id: 'nokia_aria', label: 'Nokia Aria', category: 'Nokia', paths: ringtonePaths('nokia_aria'), vibratePattern: VIBRATE.ripple, status: 'placeholder' },
  { id: 'nokia_horizon', label: 'Nokia Horizon', category: 'Nokia', paths: ringtonePaths('nokia_horizon'), vibratePattern: VIBRATE.double, status: 'placeholder' },

  // Classic & Musical
  { id: 'electronic_dance', label: 'Electronic Dance', category: 'Musical', paths: ringtonePaths('electronic_dance'), vibratePattern: VIBRATE.double, status: 'placeholder' },
  { id: 'elegant', label: 'Elegant', category: 'Musical', paths: ringtonePaths('elegant'), vibratePattern: VIBRATE.steady, status: 'placeholder' },
  { id: 'fixed_telephone', label: 'Fixed Telephone', category: 'Musical', paths: ringtonePaths('fixed_telephone'), vibratePattern: VIBRATE.steady, status: 'placeholder' },
  { id: 'interstellar', label: 'Interstellar', category: 'Musical', paths: ringtonePaths('interstellar'), vibratePattern: VIBRATE.heartbeat, status: 'placeholder' },
  { id: 'kalimba', label: 'Kalimba', category: 'Musical', paths: ringtonePaths('kalimba'), vibratePattern: VIBRATE.chime, status: 'placeholder' },
  { id: 'ukulele', label: 'Ukulele', category: 'Musical', paths: ringtonePaths('ukulele'), vibratePattern: VIBRATE.ripple, status: 'placeholder' },
  { id: 'vigorous', label: 'Vigorous', category: 'Musical', paths: ringtonePaths('vigorous'), vibratePattern: VIBRATE.pulse, status: 'placeholder' },
  { id: 'praise', label: 'Praise', category: 'Musical', paths: ringtonePaths('praise'), vibratePattern: VIBRATE.steady, status: 'placeholder' },
  { id: 'opening', label: 'Opening', category: 'Musical', paths: ringtonePaths('opening'), vibratePattern: VIBRATE.chime, status: 'placeholder' },
  { id: 'beacon', label: 'Beacon', category: 'Musical', paths: ringtonePaths('beacon'), vibratePattern: VIBRATE.pulse, status: 'placeholder' },
  { id: 'by_the_seaside', label: 'By the Seaside', category: 'Musical', paths: ringtonePaths('by_the_seaside'), vibratePattern: VIBRATE.ripple, status: 'placeholder' },
  { id: 'silk', label: 'Silk', category: 'Musical', paths: ringtonePaths('silk'), vibratePattern: VIBRATE.steady, status: 'placeholder' },
  { id: 'harp', label: 'Harp', category: 'Musical', paths: ringtonePaths('harp'), vibratePattern: VIBRATE.chime, status: 'placeholder' },
  { id: 'piano_riff', label: 'Piano Riff', category: 'Musical', paths: ringtonePaths('piano_riff'), vibratePattern: VIBRATE.double, status: 'placeholder' },
]

/** Categories in the order the settings screen renders them. */
export const RINGTONE_CATEGORIES: RingtoneCategory[] = ['iPhone', 'Samsung', 'Redmi', 'Nokia', 'Musical']

/** Returns the preset for an id, or `undefined` when unknown. */
export function getRingtonePreset(id: string): RingtonePreset | undefined {
  return RINGTONE_MANIFEST.find((preset) => preset.id === id)
}
