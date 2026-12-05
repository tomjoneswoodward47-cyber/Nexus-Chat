// Canonical emoji assets shared by every emoji surface in the app. The feed
// (reactions and the post reaction picker) and the chat/messaging modules
// (message reactions and the reaction picker) all read from this single module,
// so the reaction emoji set, the picker catalogue and the picker sizing stay
// byte-for-byte identical between the two systems.
//
// The module is dependency-free so the Node test runner can import it directly
// and assert that every consumer resolves to the same source of truth.

// The quick-reaction set shown inline on a post or message before opening the
// full picker. Order is deliberate and shared across feed and chat.
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '🔥']

// The catalogue behind the full reaction picker. Each entry keeps the emoji
// character plus lower-case search keywords so both surfaces search identically.
export const EMOJI_CATEGORIES = [
  {
    name: 'Smileys',
    icon: '😀',
    emojis: [
      { char: '😀', name: 'happy grin smile smiley' },
      { char: '😃', name: 'happy grin smile smiley' },
      { char: '😄', name: 'happy grin smile smiley' },
      { char: '😁', name: 'grin smile happy beaming' },
      { char: '😆', name: 'grin smile happy squinting' },
      { char: '😅', name: 'sweat smile happy relieved' },
      { char: '😂', name: 'joy tears laugh happy' },
      { char: '🤣', name: 'rofl laugh happy rolling' },
      { char: '😊', name: 'smile happy blush warm' },
      { char: '😇', name: 'halo innocent angel' },
      { char: '🙂', name: 'slight smile' },
      { char: '🙃', name: 'upside down silly' },
      { char: '😉', name: 'wink sly' },
      { char: '😌', name: 'relieved content calm' },
      { char: '😍', name: 'heart eyes love warm' },
      { char: '🥰', name: 'love hearts blush warm' },
      { char: '😘', name: 'blow kiss love' },
      { char: '😗', name: 'kiss' },
      { char: '😙', name: 'kiss smile' },
      { char: '😚', name: 'kiss closed eyes' },
      { char: '😋', name: 'yum delicious food' },
      { char: '😛', name: 'tongue silly' },
      { char: '😝', name: 'tongue squinting silly' },
      { char: '😜', name: 'tongue winking silly' },
      { char: '🤪', name: 'zany crazy silly' },
      { char: '🤨', name: 'raised eyebrow skeptical' },
      { char: '🧐', name: 'monocle smart' },
      { char: '🤓', name: 'nerd smart book' },
      { char: '😎', name: 'cool sunglasses sun' },
      { char: '🥸', name: 'disguise mask' },
      { char: '🤩', name: 'star struck excited' },
      { char: '🥳', name: 'party celebrate' },
      { char: '😏', name: 'smirk sly' },
      { char: '😒', name: 'unamused annoyed' },
      { char: '😞', name: 'disappointed sad' },
      { char: '😔', name: 'pensive sad' },
      { char: '😟', name: 'worried sad' },
      { char: '😕', name: 'confused' },
      { char: '🙁', name: 'frown sad' },
      { char: '☹️', name: 'frown sad' },
      { char: '😣', name: 'persevere struggle' },
      { char: '😖', name: 'confounded struggle' },
      { char: '😫', name: 'tired weary' },
      { char: '😩', name: 'weary tired' },
      { char: '🥺', name: 'pleading beg sad' },
      { char: '😢', name: 'cry tear sad' },
      { char: '😭', name: 'sob cry tear sad loud' },
      { char: '😤', name: 'triumph angry steam' },
      { char: '😠', name: 'angry mad annoyed' },
      { char: '😡', name: 'rage angry mad red' },
      { char: '😮', name: 'surprised open mouth wow shocked' },
    ],
  },
  {
    name: 'Gestures',
    icon: '👍',
    emojis: [
      { char: '👍', name: 'thumbs up like ok' },
      { char: '👎', name: 'thumbs down dislike no' },
      { char: '👊', name: 'fist punch hit' },
      { char: '✊', name: 'fist raised power' },
      { char: '🤛', name: 'fist left' },
      { char: '🤜', name: 'fist right' },
      { char: '🤞', name: 'fingers crossed luck' },
      { char: '✌️', name: 'victory peace sign' },
      { char: '🤟', name: 'love sign rock' },
      { char: '🤘', name: 'horns metal rock' },
      { char: '👌', name: 'ok sign correct' },
      { char: '🤌', name: 'pinched fingers italian' },
      { char: '🤏', name: 'pinching small' },
      { char: '👈', name: 'point left' },
      { char: '👉', name: 'point right' },
      { char: '👆', name: 'point up' },
      { char: '👇', name: 'point down' },
      { char: '☝️', name: 'point up hand' },
      { char: '✋', name: 'raised hand stop' },
      { char: '🤚', name: 'raised back hand' },
      { char: '🖐️', name: 'hand fingers splayed' },
      { char: '🖖', name: 'vulcan salute sci fi' },
      { char: '👋', name: 'wave hello goodbye' },
      { char: '🤙', name: 'call me phone' },
      { char: '💪', name: 'flex bicep strong strength' },
      { char: '🙏', name: 'please pray thanks high five' },
      { char: '🤝', name: 'handshake agree deal' },
      { char: '👏', name: 'clap applaud' },
      { char: '🙌', name: 'hooray celebrate hands' },
      { char: '🫶', name: 'heart hands love' },
    ],
  },
  {
    name: 'Hearts',
    icon: '❤️',
    emojis: [
      { char: '❤️', name: 'red heart love' },
      { char: '🧡', name: 'orange heart love' },
      { char: '💛', name: 'yellow heart love' },
      { char: '💚', name: 'green heart love' },
      { char: '💙', name: 'blue heart love' },
      { char: '💜', name: 'purple heart love' },
      { char: '🖤', name: 'black heart love' },
      { char: '🤍', name: 'white heart love' },
      { char: '🤎', name: 'brown heart love' },
      { char: '💔', name: 'broken heart sad' },
      { char: '❤️‍🔥', name: 'heart on fire love' },
      { char: '❤️‍🩹', name: 'mending heart heal' },
      { char: '❣️', name: 'heart exclamation' },
      { char: '💕', name: 'two hearts love' },
      { char: '💞', name: 'revolving hearts love' },
      { char: '💓', name: 'beating heart love' },
      { char: '💗', name: 'growing heart love' },
      { char: '💖', name: 'sparkle heart love' },
      { char: '💘', name: 'arrow heart love' },
      { char: '💝', name: 'ribbon heart gift' },
    ],
  },
  {
    name: 'Animals',
    icon: '🐱',
    emojis: [
      { char: '🐶', name: 'dog puppy pet animal' },
      { char: '🐱', name: 'cat kitten pet animal' },
      { char: '🐭', name: 'mouse rat animal' },
      { char: '🐹', name: 'hamster animal' },
      { char: '🐰', name: 'rabbit bunny animal' },
      { char: '🦊', name: 'fox animal' },
      { char: '🐻', name: 'bear animal' },
      { char: '🐼', name: 'panda animal' },
      { char: '🐨', name: 'koala animal' },
      { char: '🐯', name: 'tiger animal' },
      { char: '🦁', name: 'lion king animal' },
      { char: '🐮', name: 'cow animal' },
      { char: '🐷', name: 'pig animal' },
      { char: '🐸', name: 'frog animal' },
      { char: '🐵', name: 'monkey animal' },
      { char: '🐔', name: 'chicken bird animal' },
      { char: '🐧', name: 'penguin bird animal' },
      { char: '🐦', name: 'bird animal' },
      { char: '🦆', name: 'duck bird animal' },
      { char: '🦅', name: 'eagle bird animal' },
      { char: '🦉', name: 'owl bird animal' },
      { char: '🦋', name: 'butterfly insect' },
      { char: '🐝', name: 'bee insect honey' },
      { char: '🐛', name: 'bug caterpillar insect' },
      { char: '🐌', name: 'snail insect' },
    ],
  },
  {
    name: 'Food',
    icon: '🍎',
    emojis: [
      { char: '🍏', name: 'apple green fruit' },
      { char: '🍎', name: 'apple red fruit' },
      { char: '🍐', name: 'pear fruit' },
      { char: '🍊', name: 'orange tangerine fruit' },
      { char: '🍋', name: 'lemon fruit' },
      { char: '🍌', name: 'banana fruit' },
      { char: '🍉', name: 'watermelon fruit' },
      { char: '🍇', name: 'grape fruit' },
      { char: '🍓', name: 'strawberry fruit berry' },
      { char: '🫐', name: 'blueberry fruit berry' },
      { char: '🍔', name: 'hamburger burger fast food' },
      { char: '🍟', name: 'fries chips fast food' },
      { char: '🍕', name: 'pizza cheese fast food' },
      { char: '🥪', name: 'sandwich bread food' },
      { char: '🌮', name: 'taco mexican food' },
      { char: '🍩', name: 'donut sweet cake' },
      { char: '🍪', name: 'cookie sweet biscuit' },
      { char: '🎂', name: 'cake birthday sweet' },
      { char: '🍰', name: 'cake slice sweet' },
      { char: '🥤', name: 'soda cup drink' },
    ],
  },
  {
    name: 'Symbols',
    icon: '💡',
    emojis: [
      { char: '🔥', name: 'fire hot lit flame' },
      { char: '💡', name: 'bulb light idea' },
      { char: '🕯️', name: 'candle light' },
      { char: '🔦', name: 'flashlight light' },
      { char: '🔔', name: 'bell ring notification' },
      { char: '🔕', name: 'bell mute silent' },
      { char: '🎵', name: 'music note song' },
      { char: '🎶', name: 'music notes song' },
      { char: '🎧', name: 'headphones music' },
      { char: '🎨', name: 'palette paint art' },
      { char: '🎮', name: 'controller game video' },
      { char: '🎯', name: 'target bullseye hit' },
      { char: '🔮', name: 'crystal ball magic' },
      { char: '🎈', name: 'balloon party celebrate' },
      { char: '🎉', name: 'party popper celebrate' },
      { char: '🎊', name: 'confetti celebrate' },
      { char: '🎁', name: 'gift present box' },
      { char: '🎀', name: 'ribbon bow' },
    ],
  },
]

// Shared picker sizing/styling tokens. Both the feed and chat reaction pickers
// read these so an emoji renders at the same size with the same hit target in
// either context.
export const EMOJI_PICKER_CONFIG = {
  gridClass: 'grid grid-cols-6 gap-2',
  emojiTextClass: 'text-2xl',
  emojiButtonClass: 'h-10 w-10',
  quickReactionTextClass: 'text-lg',
}

// Searches the whole catalogue by keyword. Returns null for an empty query so
// callers can fall back to the active category, matching the picker behaviour.
export function searchEmojis(query) {
  const term = String(query || '').trim().toLowerCase()
  if (!term) return null
  return EMOJI_CATEGORIES.flatMap((category) => category.emojis)
    .filter((emoji) => emoji.name.toLowerCase().includes(term))
}

// Every emoji character in the catalogue, de-duplicated. Used by tests and any
// surface that needs to validate an emoji belongs to the shared set.
export function emojiCatalog() {
  return [...new Set(EMOJI_CATEGORIES.flatMap((category) => category.emojis.map((emoji) => emoji.char)))]
}

const CATALOG_SET = new Set(emojiCatalog())

// Whether `char` is a reaction the picker can actually produce. The inline quick
// row offers REACTION_EMOJIS and the full picker offers every catalogue emoji,
// so the catalogue is the complete, authoritative reaction universe. Anything
// outside it is a stray value (a legacy or foreign reaction) that must never be
// stored or rendered.
export function isReactionEmoji(char) {
  return typeof char === 'string' && CATALOG_SET.has(char)
}
