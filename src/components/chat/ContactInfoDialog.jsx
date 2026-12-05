/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { Lock, X } from 'lucide-react'
import Avatar from './Avatar'
import VerificationBadge from './VerificationBadge'
import { getMemberProfiles } from '../../lib/moderation'
import { formatNexusId } from '../../lib/persistence'

// Lightweight read-only contact card opened from the chat header menu. The
// directory lookup is best-effort: when it is unavailable the dialog still shows
// the locally-known name and avatar.
export default function ContactInfoDialog({ peerId, name, avatarUrl, nexusId, encrypted, onClose }) {
  const [profile, setProfile] = useState(null)

  useEffect(() => {
    let active = true
    if (!peerId) return undefined
    getMemberProfiles([peerId]).then((map) => {
      if (active) setProfile(map.get(String(peerId)) || null)
    }).catch(() => {})
    return () => { active = false }
  }, [peerId])

  const displayName = profile?.name || name || 'Nexus member'
  const resolvedNexusId = profile?.nexusId || nexusId || null

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="contact-info-title">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-sm overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h3 id="contact-info-title" className="text-base font-semibold text-foreground">Contact info</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="text-muted-foreground transition hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3 p-6 text-center">
          <Avatar src={profile?.avatarUrl || avatarUrl} alt={displayName} size="xl" />
          <div className="flex items-center gap-1.5">
            <p className="text-lg font-semibold text-foreground">{displayName}</p>
            {peerId && <VerificationBadge userId={peerId} className="h-4 w-4" />}
          </div>
          {resolvedNexusId && (
            <p className="text-sm text-muted-foreground">Nexus ID: {formatNexusId(String(resolvedNexusId))}</p>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {encrypted && <Lock className="h-3.5 w-3.5 text-primary" />}
            {encrypted ? 'Messages in this chat are end-to-end encrypted.' : 'This conversation is not end-to-end encrypted.'}
          </p>
        </div>
      </div>
    </div>
  )
}
