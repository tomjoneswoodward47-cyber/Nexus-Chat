import { readFromStorageQuick } from './settings-store.js'

type AudioContextConstructor = typeof globalThis.AudioContext

class ChatSoundController {
  private context: AudioContext | null = null
  private muted = false
  private volume = 0.5
  private lastTypingAt = 0
  private readonly typingCooldownMs = 3000
  private unlockListening = false

  constructor() {
    this.muted = readFromStorageQuick('notificationSound', true) === false
    const storedVolume = Number(readFromStorageQuick('notificationVolume', 0.5))
    this.volume = Number.isFinite(storedVolume) ? Math.max(0, Math.min(1, storedVolume)) : 0.5
  }

  setMuted(muted: boolean) {
    this.muted = Boolean(muted)
  }

  isMuted() {
    return this.muted
  }

  setVolume(volume: number) {
    this.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.5
  }

  unlockAudio() {
    if (typeof window === 'undefined') return
    try {
      const context = this.getContext()
      if (context?.state === 'suspended') {
        void context.resume().catch(() => {})
      }
    } catch {
      // Audio unlock is best-effort and must never block chat interaction.
    }
  }

  startUnlockListeners() {
    if (this.unlockListening || typeof window === 'undefined') return
    this.unlockListening = true
    const unlock = () => this.unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: false, passive: true })
    window.addEventListener('keydown', unlock, { once: false })
  }

  playSentPopSound() {
    if (this.muted) return
    const context = this.getContext()
    if (!context) return
    void this.resumeThen(() => {
      const now = context.currentTime
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(520, now)
      oscillator.frequency.exponentialRampToValueAtTime(820, now + 0.065)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(0.14 * this.volume, now + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105)
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(now)
      oscillator.stop(now + 0.12)
    })
  }

  playTypingSound(force = false) {
    if (this.muted) return
    const now = Date.now()
    if (!force && now - this.lastTypingAt < this.typingCooldownMs) return
    this.lastTypingAt = now

    const context = this.getContext()
    if (!context) return
    void this.resumeThen(() => {
      const time = context.currentTime
      const oscillator = context.createOscillator()
      const filter = context.createBiquadFilter()
      const gain = context.createGain()
      oscillator.type = 'triangle'
      oscillator.frequency.setValueAtTime(190, time)
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(620, time)
      filter.Q.setValueAtTime(0.7, time)
      gain.gain.setValueAtTime(0.0001, time)
      gain.gain.exponentialRampToValueAtTime(0.025 * this.volume, time + 0.008)
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045)
      oscillator.connect(filter)
      filter.connect(gain)
      gain.connect(context.destination)
      oscillator.start(time)
      oscillator.stop(time + 0.06)
    })
  }

  private getContext() {
    if (typeof window === 'undefined') return null
    if (this.context && this.context.state !== 'closed') return this.context
    const Context = (window as typeof window & {
      AudioContext?: AudioContextConstructor
      webkitAudioContext?: AudioContextConstructor
    }).AudioContext || (window as typeof window & {
      webkitAudioContext?: AudioContextConstructor
    }).webkitAudioContext
    if (!Context) return null
    try {
      this.context = new Context()
      this.startUnlockListeners()
      return this.context
    } catch {
      return null
    }
  }

  private async resumeThen(callback: () => void) {
    const context = this.context
    try {
      if (context?.state === 'suspended') await context.resume()
    } catch {
      return
    }
    callback()
  }
}

export const chatSounds = new ChatSoundController()
