import { useState, useCallback, useEffect, useRef } from 'react'
import { useSetting } from '../../../hooks/useSetting'
import { listNotificationTones, playNotificationTone } from '../../../lib/notification-tones'
import { Volume2, VolumeX, Bell, Play, Check, MessageSquareText } from 'lucide-react'
import SettingsRow from './SettingsRow'
import * as Switch from '@radix-ui/react-switch'
import { supabase } from '../../../lib/supabase'
import { isAppwriteAuthEnabled } from '../../../lib/appwrite'
import { getNotificationPermission, requestNotificationPermission } from '../../../lib/notifications'
import { isNativeNotificationsAvailable } from '../../../lib/nativeNotifications'
import { CALL_RINGTONES, readCallRingtoneId, setNativeCallRingtone, writeCallRingtoneId } from '../../../lib/callRingtones'
import { createRingtonePlayer, resetRingtoneAvailability, resolveRingtonePath } from '../../../lib/ringtonePlayer'
import { RINGTONE_CATEGORIES } from '../../../lib/ringtones.manifest'
import { downloadRingtone } from '../../../lib/ringtoneDownloadManager'

export default function NotificationsSettings() {
  const [notificationSound, setNotificationSound] = useSetting('notificationSound', true)
  const [notificationTone, setNotificationTone] = useSetting('notificationTone', 'chime')
  const [notificationVolume, setNotificationVolume] = useSetting('notificationVolume', 0.5)
  const [notificationPermission, setNotificationPermission] = useState('checking')
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [permissionError, setPermissionError] = useState('')
  const [permissionNotice, setPermissionNotice] = useState('')
  const [playingId, setPlayingId] = useState(null)
  const [phone, setPhone] = useState('')
  const [pendingPhone, setPendingPhone] = useState('')
  const [phoneCode, setPhoneCode] = useState('')
  const [phoneVerified, setPhoneVerified] = useState(false)
  const [smsOptIn, setSmsOptIn] = useState(false)
  const [smsBusy, setSmsBusy] = useState(false)
  const [smsError, setSmsError] = useState('')
  const [smsNotice, setSmsNotice] = useState('')
  const [callRingtoneId, setCallRingtoneId] = useState(() => readCallRingtoneId())
  const [playingCallRingtone, setPlayingCallRingtone] = useState('')
  const [availableRingtoneIds, setAvailableRingtoneIds] = useState(() => new Set())
  const [previewRingtoneNotice, setPreviewRingtoneNotice] = useState('')
  const previewRingtonePlayerRef = useRef(null)

  useEffect(() => {
    let active = true
    const refreshPermission = async () => {
      try {
        const status = await getNotificationPermission()
        if (active) setNotificationPermission(status)
      } catch (error) {
        if (active) {
          setNotificationPermission('error')
          setPermissionError(error?.message || 'Could not check notification permission.')
        }
      }
    }

    void refreshPermission()
    window.addEventListener('focus', refreshPermission)
    document.addEventListener('visibilitychange', refreshPermission)
    return () => {
      active = false
      window.removeEventListener('focus', refreshPermission)
      document.removeEventListener('visibilitychange', refreshPermission)
    }
  }, [])

  const enableMessageNotifications = async () => {
    setPermissionBusy(true)
    setPermissionError('')
    setPermissionNotice('')
    try {
      const status = await requestNotificationPermission()
      setNotificationPermission(status)
      if (status === 'granted') {
        setPermissionNotice('Message alerts are enabled for this device.')
      } else if (status === 'denied') {
        setPermissionNotice('Notifications are blocked. Allow them in this site’s browser or device settings.')
      } else if (status === 'unsupported') {
        setPermissionNotice('System notifications are not supported on this device.')
      } else {
        setPermissionNotice('Notification permission was not granted.')
      }
    } catch (error) {
      setPermissionError(error?.message || 'Could not enable message notifications.')
    } finally {
      setPermissionBusy(false)
    }
  }

  useEffect(() => {
    if (!supabase || isAppwriteAuthEnabled()) return undefined
    let active = true
    supabase.auth.getUser().then(({ data, error }) => {
      if (error) throw error
      if (!active) return
      const authUser = data.user
      setPhone(authUser?.phone || '')
      setPhoneVerified(Boolean(authUser?.phone_confirmed_at))
      setSmsOptIn(authUser?.user_metadata?.sms_transactional_opt_in === true)
    }).catch((error) => {
      if (active) setSmsError(error.message || 'Could not load SMS notification settings.')
    })
    return () => { active = false }
  }, [])

  const requestPhoneVerification = async () => {
    const normalized = phone.trim()
    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
      setSmsError('Enter a valid international phone number in E.164 format, such as +14155552671.')
      return
    }
    setSmsBusy(true)
    setSmsError('')
    setSmsNotice('')
    try {
      const { error } = await supabase.auth.updateUser({ phone: normalized })
      if (error) throw error
      setPendingPhone(normalized)
      setSmsNotice('A verification code was sent by SMS. Enter it here to confirm this number.')
    } catch (error) {
      setSmsError(error.message || 'Could not send a phone verification code.')
    } finally {
      setSmsBusy(false)
    }
  }

  const confirmPhone = async () => {
    if (!/^\d{6,8}$/.test(phoneCode)) {
      setSmsError('Enter the SMS verification code.')
      return
    }
    setSmsBusy(true)
    setSmsError('')
    setSmsNotice('')
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: pendingPhone,
        token: phoneCode,
        type: 'phone_change',
      })
      if (error) throw error
      const { data, error: userError } = await supabase.auth.getUser()
      if (userError) throw userError
      setPhone(data.user?.phone || pendingPhone)
      setPhoneVerified(Boolean(data.user?.phone_confirmed_at))
      setPendingPhone('')
      setPhoneCode('')
      setSmsNotice('Your phone number is verified.')
    } catch (error) {
      setSmsError(error.message || 'Could not verify this phone number.')
    } finally {
      setSmsBusy(false)
    }
  }

  const resendPhoneVerification = async () => {
    setSmsBusy(true)
    setSmsError('')
    setSmsNotice('')
    try {
      const { error } = await supabase.auth.updateUser({ phone: pendingPhone })
      if (error) throw error
      setSmsNotice('A new verification code was sent by SMS.')
    } catch (error) {
      setSmsError(error.message || 'Could not resend the phone verification code.')
    } finally {
      setSmsBusy(false)
    }
  }

  const updateSmsConsent = async (checked) => {
    if (checked && !phoneVerified) {
      setSmsError('Verify a phone number before opting in to SMS alerts.')
      return
    }
    setSmsBusy(true)
    setSmsError('')
    setSmsNotice('')
    try {
      const { data, error: userError } = await supabase.auth.getUser()
      if (userError) throw userError
      const { error } = await supabase.auth.updateUser({
        data: { ...userData(data.user?.user_metadata), sms_transactional_opt_in: checked },
      })
      if (error) throw error
      setSmsOptIn(checked)
      setSmsNotice(checked ? 'SMS alerts enabled.' : 'SMS alerts disabled.')
    } catch (error) {
      setSmsError(error.message || 'Could not update SMS consent.')
    } finally {
      setSmsBusy(false)
    }
  }

  const tones = listNotificationTones()
  const supportsSmsSettings = Boolean(supabase) && !isAppwriteAuthEnabled()
  const nativeNotifications = isNativeNotificationsAvailable()
  const permissionGranted = notificationPermission === 'granted'
  const permissionBlocked = notificationPermission === 'denied'
  const permissionUnsupported = notificationPermission === 'unsupported' || notificationPermission === 'unavailable'

  const handlePreviewTone = useCallback(async (toneId) => {
    setPlayingId(toneId)
    await playNotificationTone(toneId, notificationVolume)
    setTimeout(() => setPlayingId((curr) => (curr === toneId ? null : curr)), 650)
  }, [notificationVolume])

  const handleToggleSound = useCallback((checked) => {
    setNotificationSound(checked)
    if (checked) {
      playNotificationTone(notificationTone, notificationVolume)
    }
  }, [setNotificationSound, notificationTone, notificationVolume])

  const handleSelectTone = useCallback((toneId) => {
    setNotificationTone(toneId)
    handlePreviewTone(toneId)
  }, [setNotificationTone, handlePreviewTone])

  useEffect(() => {
    previewRingtonePlayerRef.current = createRingtonePlayer({ volume: notificationVolume })
    return () => {
      previewRingtonePlayerRef.current?.stop()
      previewRingtonePlayerRef.current = null
    }
  }, [notificationVolume])

  const refreshRingtoneAvailability = useCallback(async () => {
    resetRingtoneAvailability()
    const entries = await Promise.all(CALL_RINGTONES.map(async (preset) => {
      const resolved = await resolveRingtonePath(preset.paths)
      return [preset.id, Boolean(resolved)]
    }))
    setAvailableRingtoneIds(new Set(entries.filter(([, available]) => available).map(([id]) => id)))
  }, [])

  useEffect(() => {
    void refreshRingtoneAvailability()
  }, [refreshRingtoneAvailability])

  const handleSelectCallRingtone = useCallback(async (ringtoneId) => {
    previewRingtonePlayerRef.current?.stop()
    setPlayingCallRingtone('')
    setPreviewRingtoneNotice('')
    setCallRingtoneId(writeCallRingtoneId(ringtoneId))
    await setNativeCallRingtone(ringtoneId)
    await downloadRingtone(ringtoneId)
  }, [])

  const handlePreviewCallRingtone = useCallback(async (preset) => {
    const player = previewRingtonePlayerRef.current
    player?.stop()
    if (!availableRingtoneIds.has(preset.id)) {
      setPlayingCallRingtone('')
      setPreviewRingtoneNotice('Audio file not uploaded yet')
      return
    }
    setPreviewRingtoneNotice('')
    setPlayingCallRingtone(preset.id)
    const resolved = await player?.play({
      id: preset.id,
      paths: preset.paths,
      loop: false,
      onEnded: () => {
        setPlayingCallRingtone((current) => (current === preset.id ? '' : current))
      },
    })
    if (!resolved) {
      setPlayingCallRingtone((current) => (current === preset.id ? '' : current))
      setPreviewRingtoneNotice('Audio file not uploaded yet')
    }
  }, [availableRingtoneIds])

  return (
    <div className="space-y-8">
      <section className="nx-card rounded-2xl border border-border bg-card p-5" aria-labelledby="message-notifications-title">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <Bell className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h3 id="message-notifications-title" className="font-semibold text-foreground">Message alerts</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Show an operating-system alert for incoming messages when this app is open but not in focus.
              Your browser or device asks for permission only after you choose Enable. Offline alerts after
              closing the app require a configured push service.
            </p>
            {permissionGranted ? (
              <p className="mt-3 text-sm font-medium text-primary" role="status">System notifications are enabled on this device.</p>
            ) : permissionBlocked ? (
              <p className="mt-3 text-sm text-muted-foreground">Notifications are blocked. Allow them in this site’s browser or device settings.</p>
            ) : permissionUnsupported ? (
              <p className="mt-3 text-sm text-muted-foreground">System notifications are not supported on this device.</p>
            ) : (
              <>
                {notificationPermission === 'error' && (
                  <p className="mt-3 text-sm text-destructive">Notification permission could not be checked.</p>
                )}
                <button
                  type="button"
                  onClick={enableMessageNotifications}
                  disabled={permissionBusy || notificationPermission === 'checking'}
                  className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {permissionBusy
                    ? 'Requesting permission…'
                    : notificationPermission === 'checking'
                      ? 'Checking permission…'
                      : nativeNotifications ? 'Enable device alerts' : 'Enable browser alerts'}
                </button>
              </>
            )}
            {permissionError && <p role="alert" className="mt-3 text-sm text-destructive">{permissionError}</p>}
            {permissionNotice && <p role="status" className="mt-3 text-sm text-muted-foreground">{permissionNotice}</p>}
          </div>
        </div>
      </section>

      {supportsSmsSettings && (
        <section className="nx-card rounded-2xl border border-border bg-card p-5" aria-labelledby="sms-notifications-title">
          <div className="flex items-start gap-3">
            <MessageSquareText className="mt-0.5 h-5 w-5 text-primary" />
            <div className="min-w-0 flex-1">
              <h3 id="sms-notifications-title" className="font-semibold text-foreground">SMS notifications</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Verify a phone number to receive optional sign-in security alerts and identity-review status updates.
                Email sign-in is unchanged. No marketing texts are sent.
              </p>
              <label htmlFor="sms-phone" className="mt-4 block text-sm font-medium text-foreground">Mobile number</label>
              <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                <input
                  id="sms-phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="+14155552671"
                  disabled={phoneVerified || Boolean(pendingPhone) || smsBusy}
                  className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground disabled:opacity-70"
                />
                {!phoneVerified && !pendingPhone && (
                  <button
                    type="button"
                    onClick={requestPhoneVerification}
                    disabled={smsBusy}
                    className="rounded-lg border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50"
                  >
                    {smsBusy ? 'Sending…' : 'Verify number'}
                  </button>
                )}
                {phoneVerified && (
                  <button
                    type="button"
                    onClick={() => { setPhoneVerified(false); setPhone(''); setSmsOptIn(false); updateSmsConsent(false) }}
                    disabled={smsBusy}
                    className="rounded-lg border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50"
                  >
                    Change number
                  </button>
                )}
              </div>
              {pendingPhone && (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <label className="sr-only" htmlFor="sms-verification-code">SMS verification code</label>
                  <input
                    id="sms-verification-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={phoneCode}
                    onChange={(event) => setPhoneCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Verification code"
                    className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                  <button
                    type="button"
                    onClick={confirmPhone}
                    disabled={smsBusy}
                    className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    {smsBusy ? 'Verifying…' : 'Confirm number'}
                  </button>
                  <button
                    type="button"
                    onClick={resendPhoneVerification}
                    disabled={smsBusy}
                    className="rounded-lg border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPendingPhone(''); setPhoneCode(''); setSmsNotice('') }}
                    disabled={smsBusy}
                    className="rounded-lg border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50"
                  >
                    Change number
                  </button>
                </div>
              )}
              {phoneVerified && (
                <label className="mt-4 flex items-start gap-3 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={smsOptIn}
                    onChange={(event) => updateSmsConsent(event.target.checked)}
                    disabled={smsBusy}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    Send me transactional SMS sign-in alerts and identity-review status updates. Message and data
                    rates may apply. Reply STOP to opt out or turn this off here. Consent is optional and is not
                    required to use the app.
                  </span>
                </label>
              )}
              {smsError && <p role="alert" className="mt-3 text-sm text-destructive">{smsError}</p>}
              {smsNotice && <p role="status" className="mt-3 text-sm text-primary">{smsNotice}</p>}
            </div>
          </div>
        </section>
      )}
      <SettingsRow
        label="Notification sounds"
        description="Play a tone when a new notification appears"
        icon={<Bell className="w-5 h-5" />}
      >
        <div className="flex items-center justify-between gap-4 py-1 w-full">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            {notificationSound ? <Volume2 className="w-4 h-4 text-primary" /> : <VolumeX className="w-4 h-4 text-muted-foreground" />}
            <span>{notificationSound ? 'Enabled' : 'Muted'}</span>
          </div>
          <Switch.Root
            checked={notificationSound}
            onCheckedChange={handleToggleSound}
            className="relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input"
          >
            <Switch.Thumb
              className={`pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0`}
            />
          </Switch.Root>
        </div>
      </SettingsRow>

      <div>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-foreground">Notification tone</h3>
            <p className="mt-1 text-sm text-muted-foreground">Choose the sound that plays for incoming popups and system notifications.</p>
          </div>
        </div>
        <div
          className="grid gap-3 sm:grid-cols-2"
          aria-label="Notification tone selection"
        >
          {tones.map((tone) => {
            const selected = notificationTone === tone.id
            const isPlaying = playingId === tone.id
            const disabled = !notificationSound && !selected
            return (
              <button
                key={tone.id}
                type="button"
                onClick={() => handleSelectTone(tone.id)}
                disabled={disabled}
                className={`group relative flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition disabled:opacity-50 disabled:cursor-not-allowed ${
                  selected
                    ? 'border-primary bg-primary/5 ring-2 ring-primary/30 shadow-sm'
                    : 'border-border bg-card hover:border-muted-foreground/30 hover:bg-muted/40'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className={`font-medium truncate ${selected ? 'text-primary' : 'text-foreground'}`}>{tone.name}</p>
                    {selected && (
                      <span className="inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground p-0.5">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground truncate">{tone.description}</p>
                </div>
                <span
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition ${
                    isPlaying
                      ? 'border-primary bg-primary text-primary-foreground animate-pulse'
                      : 'border-border bg-muted text-muted-foreground group-hover:border-primary group-hover:text-primary'
                  }`}
                  aria-label={`Preview ${tone.name}`}
                >
                  <Play className="w-4 h-4" />
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-foreground">Incoming call ringtones</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Drop a matching .mp3 or .wav file into public/ringtones/ to enable each ringtone. Presets without a
              file are placeholders and never fall back to a substitute tone.
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void refreshRingtoneAvailability() }}
            className="shrink-0 rounded-lg border border-border bg-muted px-3 py-2 text-xs font-semibold text-foreground"
          >
            Re-check files
          </button>
        </div>
        {previewRingtoneNotice && (
          <p role="status" className="mb-3 text-sm text-muted-foreground">{previewRingtoneNotice}</p>
        )}
        <div className="space-y-5">
          {RINGTONE_CATEGORIES.map((category) => {
            const presets = CALL_RINGTONES.filter((preset) => preset.category === category)
            if (!presets.length) return null
            return (
              <div key={category}>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{category}</h4>
                <div className="grid gap-3 sm:grid-cols-2" aria-label={`${category} ringtones`}>
                  {presets.map((preset) => {
                    const selected = callRingtoneId === preset.id
                    const isPlaying = playingCallRingtone === preset.id
                    const available = availableRingtoneIds.has(preset.id)
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectCallRingtone(preset.id)}
                        className={`group flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                          selected
                            ? 'border-primary bg-primary/5 ring-2 ring-primary/30'
                            : 'border-border bg-card hover:border-muted-foreground/30 hover:bg-muted/40'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-sm font-semibold ${selected ? 'text-primary' : 'text-foreground'}`}>{preset.label}</span>
                          <span className={`mt-1 block text-xs ${available ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400'}`}>
                            {available ? 'Looping ringtone' : 'Audio file not uploaded yet'}
                          </span>
                        </span>
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={`Preview ${preset.label}`}
                          onClick={(event) => { event.stopPropagation(); void handlePreviewCallRingtone(preset) }}
                          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); void handlePreviewCallRingtone(preset) } }}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-full border ${isPlaying ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted text-muted-foreground'}`}
                        >
                          <Play className="h-4 w-4" />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <SettingsRow
        label="Notification volume"
        description="How loud to play notification tones"
        icon={<Volume2 className="w-5 h-5" />}
      >
        <div className="w-full py-2">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-sm">
              <VolumeX className="w-4 h-4 text-muted-foreground" />
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={notificationVolume}
                onChange={(e) => setNotificationVolume(parseFloat(e.target.value))}
                onMouseUp={() => playNotificationTone(notificationTone, notificationVolume)}
                onKeyUp={() => playNotificationTone(notificationTone, notificationVolume)}
                className="w-48 sm:w-64 accent-primary"
                aria-label="Notification volume"
              />
              <Volume2 className="w-4 h-4 text-muted-foreground" />
            </div>
            <span className="text-sm font-medium tabular-nums text-muted-foreground w-12 text-right">
              {Math.round(notificationVolume * 100)}%
            </span>
          </div>
        </div>
      </SettingsRow>
    </div>
  )
}

function userData(metadata) {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
}
