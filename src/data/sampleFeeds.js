import { REACTION_EMOJIS } from '../lib/emoji.js'

// ---------------------------------------------------------------------------
// Deterministic multi-language community feed.
//
// Every post belongs to a single UTC day (`daily_batch_key = YYYY-MM-DD`) and a
// day always resolves to the same 4–5 posts, so re-running the generator never
// duplicates work and a reload shows the same authors, text and dates. The base
// history spans two years back from "today"; only the reader's own posts and
// edits are persisted separately (see src/lib/sampleFeedHistory.js).
// ---------------------------------------------------------------------------

// How far back the generated history reaches (2 years of daily batches).
export const SAMPLE_FEED_DAYS = 730
// A day always produces between this many posts, inclusive.
export const SAMPLE_FEED_MIN_PER_DAY = 4
export const SAMPLE_FEED_MAX_PER_DAY = 5
// Comments attached to each post, chosen deterministically from this range.
export const SAMPLE_COMMENT_MIN = 0
export const SAMPLE_COMMENT_MAX = 12

const DAY_MS = 86400000

// A global, multi-lingual cast. Each author carries the locale metadata the
// feed renders: name, handle, country, flag and the language they post in.
export const FEED_AUTHORS = [
  { id: 'author-jp-kenji', name: 'Kenji Sato', handle: 'kenji.sato', countryName: 'Japan', countryCode: 'JP', flagEmoji: '🇯🇵', nativeLanguage: 'Japanese' },
  { id: 'author-jp-yuki', name: 'Yuki Tanaka', handle: 'yuki_t', countryName: 'Japan', countryCode: 'JP', flagEmoji: '🇯🇵', nativeLanguage: 'Japanese' },
  { id: 'author-br-larissa', name: 'Larissa Almeida', handle: 'lari.almeida', countryName: 'Brazil', countryCode: 'BR', flagEmoji: '🇧🇷', nativeLanguage: 'Portuguese' },
  { id: 'author-fr-camille', name: 'Camille Laurent', handle: 'camille.l', countryName: 'France', countryCode: 'FR', flagEmoji: '🇫🇷', nativeLanguage: 'French' },
  { id: 'author-in-ananya', name: 'Ananya Sharma', handle: 'ananya_s', countryName: 'India', countryCode: 'IN', flagEmoji: '🇮🇳', nativeLanguage: 'Hindi' },
  { id: 'author-in-arjun', name: 'Arjun Nair', handle: 'arjun.nair', countryName: 'India', countryCode: 'IN', flagEmoji: '🇮🇳', nativeLanguage: 'English' },
  { id: 'author-de-lena', name: 'Lena Fischer', handle: 'lena.fischer', countryName: 'Germany', countryCode: 'DE', flagEmoji: '🇩🇪', nativeLanguage: 'German' },
  { id: 'author-de-jonas', name: 'Jonas Weber', handle: 'jonas_w', countryName: 'Germany', countryCode: 'DE', flagEmoji: '🇩🇪', nativeLanguage: 'German' },
  { id: 'author-ke-wanjiru', name: 'Wanjiru Kamau', handle: 'wanjiru.k', countryName: 'Kenya', countryCode: 'KE', flagEmoji: '🇰🇪', nativeLanguage: 'Swahili' },
  { id: 'author-mx-sofia', name: 'Sofía Herrera', handle: 'sofia.h', countryName: 'Mexico', countryCode: 'MX', flagEmoji: '🇲🇽', nativeLanguage: 'Spanish' },
  { id: 'author-mx-diego', name: 'Diego Ramírez', handle: 'diego.ram', countryName: 'Mexico', countryCode: 'MX', flagEmoji: '🇲🇽', nativeLanguage: 'Spanish' },
  { id: 'author-kr-jiwoo', name: 'Ji-woo Park', handle: 'jiwoo.park', countryName: 'South Korea', countryCode: 'KR', flagEmoji: '🇰🇷', nativeLanguage: 'Korean' },
  { id: 'author-us-maya', name: 'Maya Chen', handle: 'maya.chen', countryName: 'United States', countryCode: 'US', flagEmoji: '🇺🇸', nativeLanguage: 'English' },
  { id: 'author-us-marcus', name: 'Marcus Bell', handle: 'marcus.bell', countryName: 'United States', countryCode: 'US', flagEmoji: '🇺🇸', nativeLanguage: 'English' },
]

// Post bodies per language, so a post reads in its author's own language.
const POST_TEMPLATES = {
  English: [
    'A good morning starts with a fresh idea and a little curiosity.',
    'Small progress is still progress. Keep building.',
    'What has everyone been listening to lately?',
    'Learning something new every day is a beautiful habit.',
    'Sharing the highlights from today — what made you smile?',
    'Today’s view was worth slowing down for.',
  ],
  Japanese: [
    'おはようございます。今日も新しいことに挑戦します。',
    '小さな一歩でも、前進は前進です。',
    '最近みんなは何を聴いていますか？',
    '毎日少しずつ学ぶのが好きです。',
    '今日の空はとてもきれいでした。',
  ],
  Portuguese: [
    'Bom dia! Um novo dia, uma nova ideia.',
    'Pequenos passos ainda são passos. Continue.',
    'O que vocês estão ouvindo ultimamente?',
    'O pôr do sol de hoje valeu a pausa.',
    'Aprender algo novo todos os dias é um hábito lindo.',
  ],
  French: [
    'Bonjour ! Une nouvelle journée, une nouvelle idée.',
    'Les petits progrès restent des progrès.',
    'Qu’écoutez-vous en ce moment ?',
    'Apprendre chaque jour, c’est une belle habitude.',
    'La vue d’aujourd’hui valait la peine de ralentir.',
  ],
  Hindi: [
    'सुप्रभात! आज एक नई शुरुआत है।',
    'छोटी प्रगति भी प्रगति है।',
    'आज किसने कुछ नया सीखा?',
    'हर दिन कुछ नया सीखना अच्छी आदत है।',
    'आज का नज़ारा बहुत सुंदर था।',
  ],
  German: [
    'Guten Morgen! Ein neuer Tag, eine neue Idee.',
    'Kleine Fortschritte sind auch Fortschritte.',
    'Was hört ihr gerade so?',
    'Jeden Tag etwas Neues zu lernen ist schön.',
    'Die Aussicht heute war das Innehalten wert.',
  ],
  Swahili: [
    'Habari za asubuhi! Siku mpya, wazo jipya.',
    'Hatua ndogo ni maendeleo pia.',
    'Mnaskiliza nini siku hizi?',
    'Kujifunza kitu kipya kila siku ni tabia nzuri.',
    'Mandhari ya leo ilistahili kutulia.',
  ],
  Spanish: [
    '¡Buenos días! Un día nuevo, una idea nueva.',
    'Los pequeños avances también son avances.',
    '¿Qué están escuchando últimamente?',
    'Aprender algo nuevo cada día es un hábito hermoso.',
    'La vista de hoy valió la pena detenerse.',
  ],
  Korean: [
    '좋은 아침이에요. 오늘도 새로운 도전!',
    '작은 발전도 발전이에요.',
    '요즘 다들 뭐 듣고 있어요?',
    '매일 조금씩 배우는 게 좋아요.',
    '오늘 노을이 정말 예뻤어요.',
  ],
}

// Comment bodies per language. Kept short; a comment never repeats the author
// of the post it sits under.
const COMMENT_TEMPLATES = {
  English: ['Love this!', 'So true.', 'Thanks for sharing.', 'This made my day.', 'Great point.', 'Interesting!'],
  Japanese: ['素敵ですね！', '本当にその通りです。', 'ありがとう！', 'いいね！', 'なるほど。'],
  Portuguese: ['Adorei!', 'Muito verdade.', 'Obrigado por compartilhar.', 'Que legal!', 'Concordo.'],
  French: ['J’adore !', 'Tellement vrai.', 'Merci du partage.', 'Très juste.', 'Bien vu !'],
  Hindi: ['बहुत बढ़िया!', 'सही कहा।', 'साझा करने के लिए धन्यवाद।', 'बहुत अच्छा।'],
  German: ['Sehr schön!', 'Stimmt genau.', 'Danke fürs Teilen.', 'Gute Idee.', 'Interessant!'],
  Swahili: ['Napenda hii!', 'Kweli kabisa.', 'Asante kwa kushiriki.', 'Nzuri sana.'],
  Spanish: ['¡Me encanta!', 'Muy cierto.', 'Gracias por compartir.', '¡Qué bueno!', 'Interesante.'],
  Korean: ['좋아요!', '정말 공감해요.', '공유 고마워요.', '멋져요!', '흥미롭네요.'],
}

// --------------------------------------------------------------- determinism

function hashString(value) {
  let hash = 2166136261
  const text = String(value)
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

// mulberry32: a small, fast, seedable PRNG. Same seed => same sequence.
function seededRandom(seed) {
  let state = hashString(seed) || 1
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/** The `YYYY-MM-DD` batch key for a timestamp. */
export function dailyBatchKey(at = Date.now()) {
  const date = at instanceof Date ? at : new Date(Number(at) || 0)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function startOfUtcDay(at) {
  return Math.floor(Number(at) / DAY_MS) * DAY_MS
}

// How many posts a given day holds. Deterministic, always within 4–5.
export function dailyPostCount(dayKey) {
  const span = SAMPLE_FEED_MAX_PER_DAY - SAMPLE_FEED_MIN_PER_DAY + 1
  return SAMPLE_FEED_MIN_PER_DAY + (hashString(dayKey) % span)
}

// ------------------------------------------------------------------ comments

function pickAuthor(rng, excludeId, used) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const author = FEED_AUTHORS[Math.floor(rng() * FEED_AUTHORS.length)]
    if (author.id !== excludeId && !used.has(author.id)) return author
  }
  // Deterministic fallback: the first author that is neither the post's author
  // nor already used, so a comment never repeats a profile within a post.
  return FEED_AUTHORS.find((author) => author.id !== excludeId && !used.has(author.id))
    || FEED_AUTHORS.find((author) => author.id !== excludeId)
    || FEED_AUTHORS[0]
}

/**
 * Deterministic comments for a post. The count is stable for a given `postId`,
 * so it never jitters between renders, and each comment is written by a
 * different profile in a language drawn from the same global cast.
 */
export function buildPostComments(postId, { createdAt = Date.now(), authorId = '' } = {}) {
  const rng = seededRandom(`${postId}:comments`)
  const span = SAMPLE_COMMENT_MAX - SAMPLE_COMMENT_MIN + 1
  const count = SAMPLE_COMMENT_MIN + Math.floor(rng() * span)
  const baseAt = new Date(createdAt).getTime() || Date.now()
  const used = new Set([authorId])
  const comments = []
  for (let index = 0; index < count; index += 1) {
    const author = pickAuthor(rng, authorId, used)
    used.add(author.id)
    const language = author.nativeLanguage
    const templates = COMMENT_TEMPLATES[language] || COMMENT_TEMPLATES.English
    const content = templates[Math.floor(rng() * templates.length)]
    const at = baseAt + (index + 1) * Math.floor(60000 + rng() * 3600000)
    comments.push({
      id: `${postId}-c${index}`,
      userId: author.id,
      userName: author.name,
      userAvatar: null,
      flagEmoji: author.flagEmoji,
      language,
      content,
      status: 'active',
      createdAt: new Date(at).toISOString(),
      edited: false,
      reactions: {},
      reactedBy: {},
      replies: [],
    })
  }
  return comments
}

// ------------------------------------------------------------------- media
//
// The community preview should read like a real, image-forward feed, so a
// deterministic slice of generated posts carries photos the same way a live
// post does (rendered by MediaGrid in src/pages/FeedsPage.jsx). Photos are
// addressed by seed, so a reload always resolves the same picture for a post.

// Themed photo seeds, so an image sits alongside text of a matching mood.
const MEDIA_TOPICS = ['city', 'coffee', 'mountain', 'street', 'harbour', 'forest', 'desk', 'skyline', 'garden', 'market', 'coastline', 'studio']

// Portrait, square and landscape variants, mixed so a multi-image post reads
// like a real gallery rather than a uniform grid.
const MEDIA_SHAPES = [[1200, 900], [1080, 1080], [1200, 1500]]

/** A stable photo URL for a seed. The same seed always resolves the same photo. */
export function sampleMediaUrl(seed, width = 1200, height = 900) {
  return `https://picsum.photos/seed/${encodeURIComponent(seed)}/${width}/${height}`
}

// Roughly two in five generated posts carry media and a few carry a small
// gallery — enough to exercise both the single-image and multi-image layouts.
// Uses its own PRNG so the post text, reactions and comments stay unchanged.
function samplePostMedia(seedKey) {
  const rng = seededRandom(`${seedKey}:media`)
  const roll = rng()
  const count = roll < 0.28 ? 1 : roll < 0.36 ? 2 : roll < 0.4 ? 3 : 0
  return Array.from({ length: count }, (_, index) => {
    const [width, height] = MEDIA_SHAPES[Math.floor(rng() * MEDIA_SHAPES.length)]
    const topic = MEDIA_TOPICS[Math.floor(rng() * MEDIA_TOPICS.length)]
    return { url: sampleMediaUrl(`${seedKey}-${index}`, width, height), type: 'image', name: `${topic}.jpg` }
  })
}

// --------------------------------------------------------------- post builder

function createPost({ dayKey, index, now }) {
  const rng = seededRandom(`${dayKey}#${index}`)
  const author = FEED_AUTHORS[Math.floor(rng() * FEED_AUTHORS.length)]
  const language = author.nativeLanguage
  const templates = POST_TEMPLATES[language] || POST_TEMPLATES.English
  const content = templates[Math.floor(rng() * templates.length)]
  // A separate, seeded stream keeps the media layout stable without disturbing
  // the author/text/reaction draw above.
  const media = samplePostMedia(`${dayKey}#${index}`)

  // Spread the day's posts between 06:00 and 22:00 UTC.
  const startOfDay = new Date(`${dayKey}T00:00:00.000Z`).getTime()
  const hour = 6 + index * 4 + Math.floor(rng() * 3)
  const minute = Math.floor(rng() * 60)
  let at = startOfDay + hour * 3600000 + minute * 60000
  // Never mint a timestamp in the future for today's batch.
  const ceiling = Number(now) - index * 60000
  if (Number.isFinite(ceiling) && at > ceiling) at = ceiling

  const reactions = {}
  REACTION_EMOJIS.slice(0, 4).forEach((emoji, emojiIndex) => {
    const count = (Math.floor(rng() * 12) + emojiIndex) % 9
    if (count > 0) reactions[emoji] = count
  })

  const id = `sample-${dayKey}-${index}`
  const createdAt = new Date(at).toISOString()
  return {
    id,
    userId: author.id,
    userName: author.name,
    userAvatar: null,
    authorName: author.name,
    authorHandle: author.handle,
    countryName: author.countryName,
    countryCode: author.countryCode,
    flagEmoji: author.flagEmoji,
    nativeLanguage: language,
    language,
    content,
    media,
    status: 'active',
    isAdminPost: index === 0 && hashString(dayKey) % 9 === 0,
    createdAt,
    updatedAt: createdAt,
    edited: false,
    reactions,
    reactedBy: {},
    comments: buildPostComments(id, { createdAt: at, authorId: author.id }),
  }
}

/**
 * Every post generated for one day, in authoring order. `now` caps timestamps
 * so today's batch never lands in the future; a past day falls back to the end
 * of that day.
 */
export function createDailyBatch(dayKey, { now } = {}) {
  const count = dailyPostCount(dayKey)
  const ceiling = Number.isFinite(Number(now)) ? Number(now) : new Date(`${dayKey}T23:59:59.000Z`).getTime()
  return Array.from({ length: count }, (_, index) => createPost({ dayKey, index, now: ceiling }))
}

/**
 * The generated history: 4–5 posts for every day across the window ending
 * today, newest first. Deterministic for a given `now`, so a reload shows the
 * same community.
 */
export function createSampleFeeds({ now = Date.now() } = {}) {
  const end = startOfUtcDay(now)
  const posts = []
  for (let offset = SAMPLE_FEED_DAYS; offset >= 0; offset -= 1) {
    const dayKey = dailyBatchKey(end - offset * DAY_MS)
    posts.push(...createDailyBatch(dayKey, { now }))
  }
  return posts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

/**
 * One fresh post for the reader's own composer. The caller overrides the
 * author fields, so this only needs a unique id, a timestamp and an empty
 * comment list.
 */
export function createSamplePost({ now = Date.now(), seed = now } = {}) {
  const id = `sample-user-${now}-${Math.floor(Math.abs(Number(seed) || 1) % 100000)}`
  const createdAt = new Date(now).toISOString()
  return {
    id,
    userId: 'sample-you',
    userName: 'You',
    userAvatar: null,
    authorName: 'You',
    authorHandle: null,
    countryName: null,
    countryCode: null,
    flagEmoji: null,
    nativeLanguage: 'English',
    language: 'English',
    content: '',
    media: [],
    status: 'active',
    isAdminPost: false,
    createdAt,
    updatedAt: createdAt,
    edited: false,
    reactions: {},
    reactedBy: {},
    comments: [],
  }
}
