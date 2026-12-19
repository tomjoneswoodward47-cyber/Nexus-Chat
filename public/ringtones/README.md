# Incoming-call ringtones (drop-in folder)

This folder holds the audio for the incoming-call ringtone picker. It ships
**empty on purpose** — the app already knows every filename it will look for.

To enable a ringtone, drop a file with the exact name below into this folder as
either **`.mp3`** or **`.wav`**. No code changes and no rebuild config are
required: the app tries the `.mp3` path first, then the `.wav` path.

Until a file exists, the app does not crash or play a substitute tone. The
picker shows an “Audio file not uploaded yet” badge, and an incoming call still
rings the UI and vibrates continuously — just without audio.

## How the lookup works

```
1. /ringtones/<id>.mp3   ← preferred
2. /ringtones/<id>.wav   ← fallback
3. /ringtones/default.mp3
4. /ringtones/default.wav
```

You may also drop a single `default.mp3` / `default.wav` as the catch-all used
whenever a selected preset has no file of its own.

## Files to drop in

| Preset id | Display name | Category | Drop-in filename |
| --- | --- | --- | --- |
| `iphone_opening` | iPhone Opening | iPhone | `iphone_opening.mp3` or `iphone_opening.wav` |
| `iphone_reflection` | iPhone Reflection | iPhone | `iphone_reflection.mp3` or `iphone_reflection.wav` |
| `iphone_marquee` | iPhone Marquee | iPhone | `iphone_marquee.mp3` or `iphone_marquee.wav` |
| `iphone_radar` | iPhone Radar | iPhone | `iphone_radar.mp3` or `iphone_radar.wav` |
| `iphone_beacon` | iPhone Beacon | iPhone | `iphone_beacon.mp3` or `iphone_beacon.wav` |
| `iphone_silk` | iPhone Silk | iPhone | `iphone_silk.mp3` or `iphone_silk.wav` |
| `samsung_over_the_horizon` | Samsung Over the Horizon | Samsung | `samsung_over_the_horizon.mp3` or `samsung_over_the_horizon.wav` |
| `samsung_morning_flower` | Samsung Morning Flower | Samsung | `samsung_morning_flower.mp3` or `samsung_morning_flower.wav` |
| `samsung_horizon_bells` | Samsung Horizon Bells | Samsung | `samsung_horizon_bells.mp3` or `samsung_horizon_bells.wav` |
| `samsung_serenity` | Samsung Serenity | Samsung | `samsung_serenity.mp3` or `samsung_serenity.wav` |
| `redmi_mi_remix` | Redmi Mi Remix | Redmi | `redmi_mi_remix.mp3` or `redmi_mi_remix.wav` |
| `redmi_mi_jazz` | Redmi Mi Jazz | Redmi | `redmi_mi_jazz.mp3` or `redmi_mi_jazz.wav` |
| `redmi_mi_electronic` | Redmi Mi Electronic | Redmi | `redmi_mi_electronic.mp3` or `redmi_mi_electronic.wav` |
| `redmi_dawn` | Redmi Dawn | Redmi | `redmi_dawn.mp3` or `redmi_dawn.wav` |
| `nokia_tune_classic` | Nokia Tune Classic | Nokia | `nokia_tune_classic.mp3` or `nokia_tune_classic.wav` |
| `nokia_pulse` | Nokia Pulse | Nokia | `nokia_pulse.mp3` or `nokia_pulse.wav` |
| `nokia_aria` | Nokia Aria | Nokia | `nokia_aria.mp3` or `nokia_aria.wav` |
| `nokia_horizon` | Nokia Horizon | Nokia | `nokia_horizon.mp3` or `nokia_horizon.wav` |
| `electronic_dance` | Electronic Dance | Musical | `electronic_dance.mp3` or `electronic_dance.wav` |
| `elegant` | Elegant | Musical | `elegant.mp3` or `elegant.wav` |
| `fixed_telephone` | Fixed Telephone | Musical | `fixed_telephone.mp3` or `fixed_telephone.wav` |
| `interstellar` | Interstellar | Musical | `interstellar.mp3` or `interstellar.wav` |
| `kalimba` | Kalimba | Musical | `kalimba.mp3` or `kalimba.wav` |
| `ukulele` | Ukulele | Musical | `ukulele.mp3` or `ukulele.wav` |
| `vigorous` | Vigorous | Musical | `vigorous.mp3` or `vigorous.wav` |
| `praise` | Praise | Musical | `praise.mp3` or `praise.wav` |
| `opening` | Opening | Musical | `opening.mp3` or `opening.wav` |
| `beacon` | Beacon | Musical | `beacon.mp3` or `beacon.wav` |
| `by_the_seaside` | By the Seaside | Musical | `by_the_seaside.mp3` or `by_the_seaside.wav` |
| `silk` | Silk | Musical | `silk.mp3` or `silk.wav` |
| `harp` | Harp | Musical | `harp.mp3` or `harp.wav` |
| `piano_riff` | Piano Riff | Musical | `piano_riff.mp3` or `piano_riff.wav` |
| — | (fallback) | — | `default.mp3` or `default.wav` |

## Mobile apps

The native iOS and Android players look in the same places, in this order:

- **iOS:** app support cache → bundled `ringtones/` folder → bundle root, each
  tried as `.mp3` then `.wav`; then `default.mp3` / `default.wav`.
- **Android:** `files/ringtones/` cache → `res/raw` → the same `default`
  filenames.

### Drop files in at runtime (no rebuild)

The cache the native ringers read first is writable while the app runs, so you
can add a ringtone to an installed app without a native rebuild or reinstall —
just copy your files into this exact folder:

| Platform | Runtime cache folder |
| --- | --- |
| iOS | `<app data container>/Library/Application Support/ringtones/` |
| Android | `/data/data/com.nexus.chat.app/files/ringtones/` |

Put the files in this folder (or any folder) and push them with the helper:

```
npm run ringtones:push -- --platform ios       # booted iOS simulator
npm run ringtones:push -- --platform android   # connected device / emulator
npm run ringtones:push -- --list               # show what would be pushed
```

The helper copies every `*.mp3` / `*.wav` from this folder into the cache above
using `xcrun simctl get_app_container` (iOS) and `adb … run-as` (Android). Notes:

- Android `run-as` needs a **debug** build; on an emulator run `adb root` first
  if you want a direct `adb push`.
- iOS `xcrun simctl` targets the **simulator**. For a physical iPhone, use
  Xcode ▸ Window ▸ Devices and Simulators ▸ *Download Container* to copy files
  into `Library/Application Support/ringtones/`, then re-upload the container.

When you ship the native apps, mirror the audio files into
`ios/App/App/ringtones/` and `android/app/src/main/res/raw/` (Android raw
resources must be lowercase and start with a letter) if you want them bundled,
or use the runtime drop-in above.
