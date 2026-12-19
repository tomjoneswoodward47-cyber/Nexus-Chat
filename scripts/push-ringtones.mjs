#!/usr/bin/env node
/**
 * Drops the ringtone files from `public/ringtones/` straight into the running
 * native app's support cache, so a freshly added `.mp3` / `.wav` becomes
 * playable on the next incoming call — no code change and no native rebuild.
 *
 *   iOS     -> <app data container>/Library/Application Support/ringtones/
 *   Android -> /data/data/com.nexus.chat.app/files/ringtones/
 *
 * Both native ringers already read these directories first: `ringtoneURL(for:)`
 * in NexusPushPlugin.swift and `startRingerFromFile(...)` in
 * IncomingCallService.java. This script only delivers the bytes into them.
 *
 * Usage:
 *   node scripts/push-ringtones.mjs                       # auto-detect platform
 *   node scripts/push-ringtones.mjs --platform ios
 *   node scripts/push-ringtones.mjs --platform android --device emulator-5554
 *   node scripts/push-ringtones.mjs --list                # show files, do nothing
 *
 * Android `run-as` needs a debuggable (debug) build; on an emulator you can
 * `adb root` first instead. iOS push needs macOS with Xcode command-line tools.
 */

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP_ID = 'com.nexus.chat.app'
const REMOTE_DIR = 'files/ringtones'

function printHelp() {
  console.log(`Usage: node scripts/push-ringtones.mjs [options]

  --platform <ios|android|auto>  Target platform (default: auto)
  --device <id>                  Android serial or iOS simulator udid/name
  --from <dir>                   Source folder (default: public/ringtones)
  --list                         List the files that would be pushed
  --help                         Show this message`)
}

function parseArgs(argv) {
  const options = {
    platform: 'auto',
    device: null,
    from: path.join(rootDir, 'public', 'ringtones'),
    list: false,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--platform') options.platform = argv[(index += 1)] || options.platform
    else if (arg === '--device') options.device = argv[(index += 1)] || null
    else if (arg === '--from') options.from = path.resolve(argv[(index += 1)] || options.from)
    else if (arg === '--list') options.list = true
    else if (arg === '--help' || arg === '-h') options.help = true
  }
  return options
}

/** Runs a command, returning the result object; throws unless `allowFailure`. */
function run(command, args, { input, allowFailure = false } = {}) {
  const result = spawnSync(command, args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.error) {
    if (allowFailure) return null
    throw result.error
  }
  if (result.status !== 0 && !allowFailure) {
    const stderr = String(result.stderr || '').trim()
    throw new Error(`${command} ${args.join(' ')} failed: ${stderr || `exit ${result.status}`}`)
  }
  return result
}

function text(result) {
  return String(result?.stdout || '').trim()
}

function hasCommand(command) {
  return !spawnSync(command, ['--version'], { encoding: 'utf8' }).error
}

/** Lists the droppable ringtone files (`.mp3` / `.wav`) in the source folder. */
function collectRingtoneFiles(fromDir) {
  if (!existsSync(fromDir)) return []
  return readdirSync(fromDir)
    .filter((name) => /\.(mp3|wav)$/i.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, filePath: path.join(fromDir, name) }))
}

function androidDevices() {
  const result = run('adb', ['devices'], { allowFailure: true })
  if (!result) return []
  return text(result)
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('*'))
    .map((line) => {
      const [serial, state] = line.split(/\s+/)
      return { serial, state }
    })
    .filter((device) => device.state === 'device')
}

function bootedSimulator() {
  const result = run('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'], { allowFailure: true })
  if (!result || result.status !== 0) return null
  try {
    const data = JSON.parse(text(result))
    for (const list of Object.values(data.devices || {})) {
      for (const device of list || []) {
        if (device?.state === 'Booted') return device.udid
      }
    }
  } catch {
    /* fall through to null */
  }
  return null
}

function detectPlatform() {
  if (process.platform === 'darwin' && bootedSimulator()) return 'ios'
  return 'android'
}

function pushAndroid(files, options) {
  if (!hasCommand('adb')) {
    console.error('adb was not found on PATH — install the Android platform-tools.')
    return 1
  }
  const devices = androidDevices()
  if (!devices.length) {
    console.error('No Android device/emulator is connected. Start one and enable USB debugging.')
    return 1
  }
  const serial = options.device || devices[0].serial
  if (options.device && !devices.some((device) => device.serial === serial)) {
    console.warn(`Device ${serial} is not in the connected list; trying anyway.`)
  }

  const prepared = run('adb', ['-s', serial, 'shell', 'run-as', APP_ID, 'mkdir', '-p', REMOTE_DIR], { allowFailure: true })
  if (!prepared || prepared.status !== 0) {
    console.error(`Could not open ${REMOTE_DIR} inside ${APP_ID}.`)
    console.error('`run-as` needs a debuggable (debug) build; on an emulator run `adb root` first.')
    return 1
  }

  let pushed = 0
  for (const file of files) {
    const remote = `run-as ${APP_ID} sh -c 'cat > ${REMOTE_DIR}/${file.name}'`
    const result = run('adb', ['-s', serial, 'shell', remote], { input: readFileSync(file.filePath), allowFailure: true })
    if (result && result.status === 0) {
      console.log(`  pushed  ${file.name} -> ${REMOTE_DIR}/${file.name}`)
      pushed += 1
    } else {
      console.error(`  failed  ${file.name}`)
    }
  }
  console.log(`Android (${serial}): pushed ${pushed}/${files.length} file(s).`)
  return pushed ? 0 : 1
}

function pushIos(files, options) {
  if (process.platform !== 'darwin') {
    console.error('iOS push needs macOS with Xcode command-line tools (xcrun simctl).')
    return 1
  }
  const udid = options.device || bootedSimulator()
  if (!udid) {
    console.error('No booted iOS simulator found. Boot one in Xcode, or pass --device <udid>.')
    return 1
  }
  const container = run('xcrun', ['simctl', 'get_app_container', udid, APP_ID, 'data'], { allowFailure: true })
  if (!container || container.status !== 0) {
    console.error(`Could not read the data container for ${APP_ID} on ${udid}.`)
    console.error('Install and launch the app on that simulator first.')
    return 1
  }

  const target = path.join(text(container), 'Library', 'Application Support', 'ringtones')
  mkdirSync(target, { recursive: true })
  let pushed = 0
  for (const file of files) {
    try {
      copyFileSync(file.filePath, path.join(target, file.name))
      console.log(`  copied  ${file.name} -> ${path.join(target, file.name)}`)
      pushed += 1
    } catch (error) {
      console.error(`  failed  ${file.name}: ${error.message}`)
    }
  }
  console.log(`iOS (${udid}): pushed ${pushed}/${files.length} file(s).`)
  return pushed ? 0 : 1
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return 0
  }

  const files = collectRingtoneFiles(options.from)
  if (!files.length) {
    console.error(`No .mp3 or .wav files in ${options.from}.`)
    console.error('Drop your files there first — see public/ringtones/README.md for the exact filenames.')
    return 1
  }
  if (options.list) {
    console.log(`${files.length} ringtone file(s) in ${options.from}:`)
    for (const file of files) console.log(`  ${file.name}`)
    return 0
  }

  const platform = options.platform === 'auto' ? detectPlatform() : options.platform
  if (platform !== 'ios' && platform !== 'android') {
    console.error(`Unknown platform "${platform}". Use ios, android or auto.`)
    return 1
  }
  console.log(`Pushing ${files.length} ringtone file(s) to ${platform}…`)
  return platform === 'ios' ? pushIos(files, options) : pushAndroid(files, options)
}

process.exitCode = main()
