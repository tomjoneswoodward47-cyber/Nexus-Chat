// Generic sample feed for the Feeds page. When the live feed is empty — or the
// database is unavailable — the page shows these posts so the surface always
// looks alive.
//
// The module is dependency-free so the Node test runner can import it directly
// and the browser bundle stays small. The generator is deterministic for a
// given seed: the same seed always picks the same accounts and copy, so the
// "random" assignment is verifiable.
//
// Historical posts follow one rule: 6 to 9 posts per calendar day over a rolling
// window of the last SAMPLE_FEED_DAYS days, spread evenly across each day and
// never dated in the future. The copy is drawn from a multi-language pool so a
// single feed mixes many languages, and every post carries the name of the
// language it is written in (`language`) so the UI can label it.

import { REACTION_EMOJIS } from '../lib/emoji.js'

// The rolling window of history, in days. The baseline seeds a full feed for
// every day in this window so pagination and the timeframe filters all have
// content, while staying small enough to persist comfortably in localStorage.
export const SAMPLE_FEED_DAYS = 365

// Each calendar day in the window carries between this many and this many posts.
export const SAMPLE_FEED_MIN_PER_DAY = 6
export const SAMPLE_FEED_MAX_PER_DAY = 9

// A newly auto-created post is placed on a random day within this many days of
// now (inclusive), at a random time of day, clamped so it is never future-dated.
export const SAMPLE_FEED_RECENT_DAYS = 14

const DAY = 86400000
const MINUTE = 60000

// Generic, brand-safe copy in several languages. Each entry names the language
// (used as the post's `language` label), carries a pool of posts written in it,
// and carries a pool of native-language author names. A feed therefore reads as
// a genuinely multi-language community where every post — and every name on it —
// belongs to the same language, so a post is never authored by someone whose
// name is in a different language. Avatars are left null so the Avatar
// component renders a themed initials badge (no external image dependency).
export const LANGUAGES = [
  {
    code: 'en',
    name: 'English',
    authors: [
      { id: 'sample-en-1', name: 'Ava Thompson' },
      { id: 'sample-en-2', name: 'Noah Bennett' },
      { id: 'sample-en-3', name: 'Mia Carter' },
      { id: 'sample-en-4', name: 'Liam Hayes' },
      { id: 'sample-en-5', name: 'Isla Morgan' },
    ],
    posts: [
      'Just discovered Nexus Chat and the encrypted messaging feels really solid.',
      'Anyone else loving the dark theme? Much easier on the eyes at night.',
      'Group calls were rock solid all week — really smooth audio.',
      'Voice notes are so handy for quick updates with the team.',
    ],
  },
  {
    code: 'es',
    name: 'Spanish',
    authors: [
      { id: 'sample-es-1', name: 'Sofía Ramírez' },
      { id: 'sample-es-2', name: 'Mateo Fernández' },
      { id: 'sample-es-3', name: 'Lucía Torres' },
      { id: 'sample-es-4', name: 'Diego Morales' },
      { id: 'sample-es-5', name: 'Valentina Cruz' },
    ],
    posts: [
      'Acabo de descubrir Nexus Chat y el cifrado me parece excelente.',
      '¿Alguien más ama el tema oscuro? Descansa mucho la vista.',
      'Las llamadas grupales funcionaron perfectas toda la semana.',
      'Los mensajes de voz son perfectos para avisos rápidos al equipo.',
    ],
  },
  {
    code: 'fr',
    name: 'French',
    authors: [
      { id: 'sample-fr-1', name: 'Camille Laurent' },
      { id: 'sample-fr-2', name: 'Louis Moreau' },
      { id: 'sample-fr-3', name: 'Élodie Girard' },
      { id: 'sample-fr-4', name: 'Hugo Lefèvre' },
      { id: 'sample-fr-5', name: 'Chloé Dubois' },
    ],
    posts: [
      'Je viens de découvrir Nexus Chat et le chiffrement est excellent.',
      'Qui d’autre aime le thème sombre ? Beaucoup plus reposant.',
      'Les appels de groupe ont été impeccables toute la semaine.',
      'Les messages vocaux sont parfaits pour les nouvelles rapides.',
    ],
  },
  {
    code: 'de',
    name: 'German',
    authors: [
      { id: 'sample-de-1', name: 'Hannah Weber' },
      { id: 'sample-de-2', name: 'Jonas Fischer' },
      { id: 'sample-de-3', name: 'Lena Schneider' },
      { id: 'sample-de-4', name: 'Felix Wagner' },
      { id: 'sample-de-5', name: 'Mia Hoffmann' },
    ],
    posts: [
      'Ich habe Nexus Chat gerade entdeckt — die Verschlüsselung überzeugt.',
      'Mag noch jemand das dunkle Design? Viel angenehmer nachts.',
      'Gruppenanrufe liefen die ganze Woche stabil und klar.',
      'Sprachnachrichten sind ideal für kurze Updates im Team.',
    ],
  },
  {
    code: 'pt',
    name: 'Portuguese',
    authors: [
      { id: 'sample-pt-1', name: 'Beatriz Almeida' },
      { id: 'sample-pt-2', name: 'Tiago Carvalho' },
      { id: 'sample-pt-3', name: 'Mariana Costa' },
      { id: 'sample-pt-4', name: 'Rafael Nunes' },
      { id: 'sample-pt-5', name: 'Inês Ferreira' },
    ],
    posts: [
      'Acabei de descobrir o Nexus Chat e a criptografia é excelente.',
      'Alguém mais adora o tema escuro? Muito melhor à noite.',
      'As chamadas em grupo funcionaram perfeitamente a semana toda.',
      'Mensagens de voz são ótimas para recados rápidos à equipe.',
    ],
  },
  {
    code: 'it',
    name: 'Italian',
    authors: [
      { id: 'sample-it-1', name: 'Giulia Romano' },
      { id: 'sample-it-2', name: 'Marco Ferrari' },
      { id: 'sample-it-3', name: 'Chiara Ricci' },
      { id: 'sample-it-4', name: 'Luca Conti' },
      { id: 'sample-it-5', name: 'Sofia Greco' },
    ],
    posts: [
      'Ho appena scoperto Nexus Chat e la crittografia è ottima.',
      'A qualcun altro piace il tema scuro? Molto più riposante.',
      'Le chiamate di gruppo sono state perfette tutta la settimana.',
      'I messaggi vocali sono comodi per aggiornamenti rapidi.',
    ],
  },
  {
    code: 'hi',
    name: 'Hindi',
    authors: [
      { id: 'sample-hi-1', name: 'आरव शर्मा' },
      { id: 'sample-hi-2', name: 'अनन्या वर्मा' },
      { id: 'sample-hi-3', name: 'रोहन गुप्ता' },
      { id: 'sample-hi-4', name: 'प्रिया नायर' },
      { id: 'sample-hi-5', name: 'विक्रम सिंह' },
    ],
    posts: [
      'मैंने अभी Nexus Chat खोजा और एन्क्रिप्शन शानदार लगता है।',
      'डार्क थीम किसे पसंद नहीं? रात में आँखों के लिए बेहतर है।',
      'ग्रुप कॉल पूरे हफ़्ते बहुत साफ़ और स्थिर रहीं।',
      'वॉइस नोट्स टीम को जल्दी अपडेट भेजने के लिए बहुत उपयोगी हैं।',
    ],
  },
  {
    code: 'ja',
    name: 'Japanese',
    authors: [
      { id: 'sample-ja-1', name: '佐藤 陽菜' },
      { id: 'sample-ja-2', name: '鈴木 蓮' },
      { id: 'sample-ja-3', name: '高橋 結衣' },
      { id: 'sample-ja-4', name: '田中 悠真' },
      { id: 'sample-ja-5', name: '伊藤 さくら' },
    ],
    posts: [
      'Nexus Chat を見つけました。暗号化が本当にしっかりしています。',
      'ダークテーマいいですね。夜でも目が楽です。',
      'グループ通話が一週間ずっと快適でした。',
      'ボイスメモはチームへの手軽な連絡に便利です。',
    ],
  },
  {
    code: 'ko',
    name: 'Korean',
    authors: [
      { id: 'sample-ko-1', name: '김지우' },
      { id: 'sample-ko-2', name: '이서준' },
      { id: 'sample-ko-3', name: '박서연' },
      { id: 'sample-ko-4', name: '최민준' },
      { id: 'sample-ko-5', name: '정하윤' },
    ],
    posts: [
      'Nexus Chat을 알게 됐는데 암호화가 아주 탄탄해요.',
      '다크 테마 정말 좋아요. 밤에도 눈이 편해요.',
      '이번 주 내내 그룹 통화가 아주 안정적이었어요.',
      '음성 메모는 팀에 빠르게 알릴 때 편리해요.',
    ],
  },
  {
    code: 'zh',
    name: 'Chinese',
    authors: [
      { id: 'sample-zh-1', name: '王小明' },
      { id: 'sample-zh-2', name: '李思思' },
      { id: 'sample-zh-3', name: '张伟' },
      { id: 'sample-zh-4', name: '刘洋' },
      { id: 'sample-zh-5', name: '陈静' },
    ],
    posts: [
      '刚发现 Nexus Chat，加密保护做得很到位。',
      '有人也喜欢深色主题吗？晚上看眼睛舒服多了。',
      '这一周群组通话一直很稳定清晰。',
      '语音留言用来给团队快速留言非常方便。',
    ],
  },
  {
    code: 'ru',
    name: 'Russian',
    authors: [
      { id: 'sample-ru-1', name: 'Анна Смирнова' },
      { id: 'sample-ru-2', name: 'Дмитрий Козлов' },
      { id: 'sample-ru-3', name: 'Екатерина Волкова' },
      { id: 'sample-ru-4', name: 'Иван Соколов' },
      { id: 'sample-ru-5', name: 'Мария Попова' },
    ],
    posts: [
      'Только что нашёл Nexus Chat — шифрование на высоте.',
      'Кому ещё нравится тёмная тема? Ночью глазам легче.',
      'Групповые звонки всю неделю работали отлично.',
      'Голосовые сообщения удобны для быстрых новостей команде.',
    ],
  },
  {
    code: 'ar',
    name: 'Arabic',
    authors: [
      { id: 'sample-ar-1', name: 'أحمد العلي' },
      { id: 'sample-ar-2', name: 'سارة الحسن' },
      { id: 'sample-ar-3', name: 'محمد الشريف' },
      { id: 'sample-ar-4', name: 'ليلى المنصور' },
      { id: 'sample-ar-5', name: 'يوسف خالد' },
    ],
    posts: [
      'اكتشفت Nexus Chat للتو، والتشفير رائع حقًا.',
      'من أيضًا يحب المظهر الداكن؟ أرحم للعين ليلًا.',
      'مكالمات المجموعة كانت ممتازة طوال الأسبوع.',
      'الرسائل الصوتية مفيدة للتحديثات السريعة للفريق.',
    ],
  },
]

// Picks a language and one of its posts in a single deterministic step so the
// content always matches the language it is labelled with.
function pickLanguage(rng) {
  const language = LANGUAGES[Math.floor(rng() * LANGUAGES.length)]
  const text = language.posts[Math.floor(rng() * language.posts.length)]
  return { language, text }
}

// Picks a native author from the SAME language entry the copy came from, so a
// user's displayed name is always in the language of their post. This is the
// single source of authoring identity: no caller can pick a name from one
// language for content written in another.
function pickAuthor(rng, language) {
  return language.authors[Math.floor(rng() * language.authors.length)]
}

const COMMENT_COPY = [
  'Love this!',
  'So true.',
  'Great to hear!',
  'Nice one 🙌',
  'Could not agree more.',
  'Thanks for sharing!',
]

// Seed reactions use the same shared set the feed and chat reaction interfaces
// offer, so a seeded post reacts with emojis the picker can also produce.
const REACTIONS = REACTION_EMOJIS

// Small deterministic PRNG (mulberry32) so a fixed seed always yields the same
// account/content assignment.
function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function startOfUtcDay(ms) {
  return Math.floor(ms / DAY) * DAY
}

// A stable, human-readable day key (YYYYMMDD, UTC) used to build unique ids.
function dayKey(ms) {
  const d = new Date(ms)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}${month}${day}`
}

function reactionCounts(rng) {
  const counts = {}
  const kinds = 1 + Math.floor(rng() * 3)
  for (let i = 0; i < kinds; i += 1) {
    const emoji = REACTIONS[Math.floor(rng() * REACTIONS.length)]
    counts[emoji] = (counts[emoji] || 0) + 1 + Math.floor(rng() * 40)
  }
  return counts
}

function buildComments(rng, post, end, language) {
  const createdMs = new Date(post.createdAt).getTime()
  const window = Math.max(MINUTE, end - createdMs)
  const count = Math.floor(rng() * 3) // 0, 1 or 2 comments
  const comments = []
  for (let i = 0; i < count; i += 1) {
    // Commenters share the post's language so a name never crosses languages.
    const author = pickAuthor(rng, language)
    // Clamp so a comment never lands after the feed's "now".
    const at = new Date(Math.min(end, createdMs + Math.floor(rng() * window))).toISOString()
    comments.push({
      id: `${post.id}-comment-${i + 1}`,
      userId: author.id,
      userName: author.name,
      parentId: null,
      content: COMMENT_COPY[Math.floor(rng() * COMMENT_COPY.length)],
      status: 'active',
      createdAt: at,
      updatedAt: at,
      edited: false,
      reactions: {},
      reactedBy: {},
      replies: [],
    })
  }
  return comments
}

// Builds the posts for one calendar day: 3–5 of them, spread evenly across the
// day. `span` is the length of the day that has actually elapsed (a full day for
// past days, the elapsed part of today for the current day), so nothing is ever
// dated in the future.
function buildDayPosts(rng, { dayStart, span, key, end }, sink) {
  const perDay = SAMPLE_FEED_MIN_PER_DAY
    + Math.floor(rng() * (SAMPLE_FEED_MAX_PER_DAY - SAMPLE_FEED_MIN_PER_DAY + 1))
  for (let slot = 0; slot < perDay; slot += 1) {
    const { language, text } = pickLanguage(rng)
    const author = pickAuthor(rng, language)
    // Each slot owns an equal slice of the day and the post sits near its
    // centre; the small jitter breaks the regular cadence without letting the
    // posts bunch up, so they stay evenly spread across the whole day.
    const fraction = (slot + 0.5 + (rng() - 0.5) * 0.5) / perDay
    const at = Math.round(dayStart + fraction * span)
    const createdAt = new Date(Math.min(at, end)).toISOString()
    const post = {
      id: `sample-post-${key}-${slot + 1}`,
      userId: author.id,
      userName: author.name,
      userAvatar: null,
      content: text,
      language: language.name,
      media: [],
      status: 'active',
      isAdminPost: false,
      createdAt,
      updatedAt: createdAt,
      edited: false,
      reactions: reactionCounts(rng),
      reactedBy: {},
      comments: [],
      sample: true,
    }
    post.comments = buildComments(rng, post, end, language)
    sink.push(post)
  }
}

// Builds the baseline feed: 3–5 posts for every calendar day in the rolling
// SAMPLE_FEED_DAYS-day window ending today. Posts are returned newest first to
// match the live feed's created_at descending order.
export function createSampleFeeds({ now = Date.now(), seed = now } = {}) {
  const rng = mulberry32(seed)
  const end = Math.round(Number(now) || Date.now())
  const todayStart = startOfUtcDay(end)

  const posts = []
  for (let offset = SAMPLE_FEED_DAYS - 1; offset >= 0; offset -= 1) {
    const dayStart = todayStart - offset * DAY
    // Past days are whole; today only runs up to "now", so nothing is future.
    const span = Math.max(1, Math.min(DAY, end - dayStart + 1))
    buildDayPosts(rng, { dayStart, span, key: dayKey(dayStart), end }, posts)
  }

  return posts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

// A single freshly auto-created sample post. Its timestamp is a random day
// within the recent window and a random time of day, clamped so it is never in
// the future — deliberately avoiding any predictable sequential cadence. The id
// encodes the timestamp plus a seed-derived suffix, so posts created at the same
// millisecond still get distinct, stable ids.
export function createSamplePost({ now = Date.now(), seed = now } = {}) {
  const rng = mulberry32(seed)
  const end = Math.round(Number(now) || Date.now())
  const todayStart = startOfUtcDay(end)

  const daysAgo = Math.floor(rng() * (SAMPLE_FEED_RECENT_DAYS + 1))
  const dayStart = todayStart - daysAgo * DAY
  const span = Math.max(1, Math.min(DAY, end - dayStart + 1))
  const at = Math.min(end, Math.round(dayStart + rng() * span))

  const { language, text } = pickLanguage(rng)
  const author = pickAuthor(rng, language)
  const createdAt = new Date(at).toISOString()
  const post = {
    id: `sample-post-${at}-${Math.floor(rng() * 16777216)}`,
    userId: author.id,
    userName: author.name,
    userAvatar: null,
    content: text,
    language: language.name,
    media: [],
    status: 'active',
    isAdminPost: false,
    createdAt,
    updatedAt: createdAt,
    edited: false,
    reactions: reactionCounts(rng),
    reactedBy: {},
    comments: [],
    sample: true,
  }
  post.comments = buildComments(rng, post, end, language)
  return post
}
