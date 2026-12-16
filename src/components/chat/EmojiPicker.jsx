import { useEffect } from 'react'
import data from '@emoji-mart/data'
import EmojiMartPicker from '@emoji-mart/react'

// emoji-mart ships the latest Unicode emoji set, so search, skin tones and
// rendering stay consistent across platforms instead of relying on per-device
// font glyphs. The app is permanently light (no theme toggle), so the picker
// is pinned to the light theme.
export default function EmojiPicker({ onSelect, onClose }) {
  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  return (
    <div className="chat-emoji-picker chat-enter" role="dialog" aria-label="Emoji picker">
      <EmojiMartPicker
        data={data}
        theme="light"
        locale="en"
        previewPosition="none"
        skinTonePosition="preview"
        navPosition="bottom"
        searchPosition="sticky"
        perLine={8}
        emojiSize={22}
        emojiButtonSize={34}
        onEmojiSelect={(emoji) => { onSelect?.(emoji?.native || emoji?.id || '') }}
      />
    </div>
  )
}
