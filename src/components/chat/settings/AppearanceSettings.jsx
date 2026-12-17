import { useSetting } from '../../../hooks/useSetting'
import { WALLPAPERS } from '../../../lib/wallpapers'
import SettingsRow from './SettingsRow'
import { BadgeCheck, Check, Image } from 'lucide-react'

export default function AppearanceSettings() {
  const [chatWallpaper, setChatWallpaper] = useSetting('chatWallpaper', 'nature')
  const [badgeBlue, setBadgeBlue] = useSetting('badgeBlue', null)

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 mb-4">
          <Image className="w-5 h-5 text-muted-foreground" />
          <h3 className="text-lg font-semibold text-foreground">
            Change Chat Wallpaper
          </h3>
        </div>
        <p className="text-sm text-muted-foreground mb-4">
          Choose from open-source wallpapers. All patterns are CC0 licensed.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {WALLPAPERS.map(wallpaper => {
            const isSelected = chatWallpaper === wallpaper.id
            return (
              <button
                key={wallpaper.id}
                onClick={() => setChatWallpaper(wallpaper.id)}
                className={`relative rounded-xl overflow-hidden border-2 transition-all duration-200 aspect-square ${
                  isSelected
                    ? 'border-primary ring-2 ring-primary/30'
                    : 'border-border hover:border-muted-foreground'
                }`}
              >
                <div
                  className="w-full h-full"
                  style={
                    wallpaper.url
                      ? {
                          backgroundImage: `url(${wallpaper.url})`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                        }
                      : { background: wallpaper.preview }
                  }
                />
                {isSelected && (
                  <div className="absolute top-2 right-2 bg-primary rounded-full p-1">
                    <Check className="w-3 h-3 text-primary-foreground" />
                  </div>
                )}
                <div className="absolute bottom-0 left-0 right-0 bg-black/50 px-2 py-1">
                  <p className="text-xs text-white truncate">{wallpaper.name}</p>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <SettingsRow label="Selected Wallpaper">
        <span className="text-sm text-muted-foreground">
          {WALLPAPERS.find(w => w.id === chatWallpaper)?.name || 'Default'}
        </span>
      </SettingsRow>

      <div className="nx-card rounded-2xl border border-border bg-card p-4 space-y-3">
        <p className="font-semibold text-foreground">Verification badge color</p>
        <p className="text-sm text-muted-foreground">The blue verified check is shown for Premium Members (granted by the workspace team) and for members who verified their identity.</p>
        {[['Verified badge (blue)', badgeBlue, setBadgeBlue, '#0A9CFF', 'fill-badge-blue']].map(([label, val, set, def, fill]) => (
          <div key={label} className="flex items-center gap-3">
            <BadgeCheck className={`w-6 h-6 ${fill} text-background`} />
            <span className="flex-1 text-sm text-foreground">{label}</span>
            <input type="color" value={val || def} onChange={(e) => set(e.target.value)} aria-label={`${label} color`} className="h-8 w-10 cursor-pointer rounded border border-border bg-background" />
            {val && <button onClick={() => set(null)} className="text-xs text-primary hover:underline">Reset</button>}
          </div>
        ))}
      </div>
    </div>
  )
}
