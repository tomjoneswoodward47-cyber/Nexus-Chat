import { useState } from 'react';
import { XMarkIcon, MagnifyingGlassIcon } from '@heroicons/react/24/solid';
import { EMOJI_CATEGORIES, EMOJI_PICKER_CONFIG, searchEmojis } from '../../lib/emoji.js';

// The full reaction picker. It reads the shared catalogue and sizing tokens from
// `lib/emoji.js`, so the same component serves the feed post reactions and the
// chat message reactions with an identical interface.
export default function UniversalEmojiPicker({ onSelect, onClose, title = 'Select Reaction Emoji' }) {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState(EMOJI_CATEGORIES[0].name);

  const filteredEmojis = searchEmojis(search);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      {/* Click outside to close */}
      <div className="absolute inset-0 cursor-default" onClick={onClose} />

      <div className="relative bg-card w-full max-w-sm rounded-2xl shadow-xl overflow-hidden border border-border flex flex-col h-[min(400px,calc(100dvh_-_2rem))] z-10 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-3 border-b border-border flex items-center justify-between bg-card">
          <span className="font-bold text-foreground text-sm">{title}</span>
          <button onClick={onClose} className="p-1 hover:bg-muted rounded-full transition">
            <XMarkIcon className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        {/* Search */}
        <div className="p-2 border-b border-border bg-card">
          <div className="relative">
            <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search emojis..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-muted border-none rounded-lg text-xs text-foreground focus:ring-1 focus:ring-primary focus:outline-none"
            />
          </div>
        </div>

        {/* Categories Selector */}
        {!filteredEmojis && (
          <div className="flex justify-around border-b border-border bg-muted/20 py-1 flex-shrink-0">
            {EMOJI_CATEGORIES.map(category => (
              <button
                key={category.name}
                onClick={() => setActiveCategory(category.name)}
                className={`p-1.5 rounded-lg text-base hover:bg-muted transition-colors ${
                  activeCategory === category.name ? 'bg-muted scale-110 shadow-sm border border-border/60' : ''
                }`}
                title={category.name}
              >
                {category.icon}
              </button>
            ))}
          </div>
        )}

        {/* Emojis Grid Container */}
        <div className="flex-1 overflow-y-auto p-3">
          {filteredEmojis ? (
            filteredEmojis.length === 0 ? (
              <p className="text-center text-xs text-muted-foreground mt-8">No matching emojis</p>
            ) : (
              <div className={EMOJI_PICKER_CONFIG.gridClass}>
                {filteredEmojis.map((emoji, index) => (
                  <button
                    key={index}
                    onClick={() => onSelect(emoji.char)}
                    className={`${EMOJI_PICKER_CONFIG.emojiTextClass} ${EMOJI_PICKER_CONFIG.emojiButtonClass} flex items-center justify-center hover:bg-muted active:scale-90 rounded-lg transition`}
                  >
                    {emoji.char}
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className={EMOJI_PICKER_CONFIG.gridClass}>
              {EMOJI_CATEGORIES.find(cat => cat.name === activeCategory)?.emojis.map((emoji, index) => (
                <button
                  key={index}
                  onClick={() => onSelect(emoji.char)}
                  className={`${EMOJI_PICKER_CONFIG.emojiTextClass} ${EMOJI_PICKER_CONFIG.emojiButtonClass} flex items-center justify-center hover:bg-muted active:scale-90 rounded-lg transition`}
                >
                  {emoji.char}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
