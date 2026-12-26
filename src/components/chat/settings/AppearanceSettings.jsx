import { useSetting } from '../../../hooks/useSetting'
import { WALLPAPERS } from '../../../lib/wallpapers'
import SettingsRow from './SettingsRow'
import { BadgeCheck, Check, Image } from 'lucide-react'

export default function AppearanceSettings() {
  const [chatWallpaper, setChatWallpaper] = useSetting('chatWallpaper', 'nature')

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

      <div className="nx-card rounded-2xl border border-border bg-card p-4 space-y-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-badge-blue/10">
            <BadgeCheck className="h-6 w-6 fill-badge-blue text-background" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold text-foreground">Blue verification badge</p>
            <p className="text-xs text-muted-foreground">Fixed colour — always the Nexus blue</p>
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          The blue verified check appears next to the name of Premium Members (granted by the workspace
          team) and members who have verified their identity. Its colour is fixed so it stays instantly
          recognisable everywhere in the app.
        </p>

        <ul className="space-y-2.5">
          <li className="flex items-start gap-2.5 text-sm text-foreground">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-badge-blue" aria-hidden="true" />
            <span>Premium Members — granted directly by the workspace team.</span>
          </li>
          <li className="flex items-start gap-2.5 text-sm text-foreground">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-badge-blue" aria-hidden="true" />
            <span>Identity-verified members — complete verification in Settings → Verification.</span>
          </li>
        </ul>
      </div>
    </div>
  )
}
