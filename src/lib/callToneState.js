export const CALL_TONE_STATES = {
  IDLE: 'idle',
  RINGBACK: 'ringback',
  EARLY_MEDIA: 'early-media',
  RINGER: 'ringer',
  ACTIVE: 'active',
  ENDED: 'ended',
}

export function createCallToneState() {
  return { state: CALL_TONE_STATES.IDLE, earlyMediaActive: false }
}

export function reduceCallToneState(current, event) {
  const tone = current || createCallToneState()
  const type = String(event?.type || '')

  if (type === 'incoming-ring') {
    return { state: CALL_TONE_STATES.RINGER, earlyMediaActive: false }
  }
  if (type === 'ringing-180') {
    if (tone.earlyMediaActive) return { ...tone, state: CALL_TONE_STATES.EARLY_MEDIA }
    return { state: CALL_TONE_STATES.RINGBACK, earlyMediaActive: false }
  }
  if (type === 'early-media-183') {
    return { state: CALL_TONE_STATES.EARLY_MEDIA, earlyMediaActive: true }
  }
  if (type === 'early-media-ended') {
    return { state: tone.state === CALL_TONE_STATES.EARLY_MEDIA
      ? CALL_TONE_STATES.RINGBACK
      : tone.state, earlyMediaActive: false }
  }
  if (['answered-200', 'active', 'declined-486', 'declined-603', 'rejected-607', 'canceled-487', 'cancel', 'hangup', 'timeout', 'network-drop'].includes(type)) {
    return { state: type.startsWith('answered') || type === 'active'
      ? CALL_TONE_STATES.ACTIVE
      : CALL_TONE_STATES.ENDED, earlyMediaActive: false }
  }
  return tone
}
