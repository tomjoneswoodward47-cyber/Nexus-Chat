// Generic sample feed for the Feeds page. When the live feed is empty — or the
// database is unavailable — the page shows these posts so the surface always
// looks alive.
//
// The module is dependency-free so the Node test runner can import it directly
// and the browser bundle stays small. The generator is deterministic for a
// given seed: the same seed always picks the same accounts and copy, so the
// "random" assignment is verifiable.
//
// Historical posts follow one rule: 3 to 5 posts per calendar day over a rolling
// window of the last SAMPLE_FEED_DAYS days, spread evenly across each day and
// never dated in the future.

// The rolling window of history, in days. The baseline seeds a full feed for
// every day in this window so pagination and the timeframe filters all have
// content, while staying small enough to persist comfortably in localStorage.
export const SAMPLE_FEED_DAYS = 365

// Each calendar day in the window carries between this many and this many posts.
export const SAMPLE_FEED_MIN_PER_DAY = 3
export const SAMPLE_FEED_MAX_PER_DAY = 5

// A newly auto-created post is placed on a random day within this many days of
// now (inclusive), at a random time of day, clamped so it is never future-dated.
export const SAMPLE_FEED_RECENT_DAYS = 14

const DAY = 86400000
const MINUTE = 60000

// Generic, brand-safe accounts. Avatars are left null so the Avatar component
// renders a themed initials badge (no external image dependency).
const ACCOUNTS = [
  { id: 'sample-ava', name: 'Ava Thompson' },
  { id: 'sample-noah', name: 'Noah Bennett' },
  { id: 'sample-mia', name: 'Mia Carter' },
  { id: 'sample-liam', name: 'Liam Hayes' },
  { id: 'sample-sofia', name: 'Sofia Reyes' },
  { id: 'sample-ethan', name: 'Ethan Brooks' },
  { id: 'sample-isla', name: 'Isla Morgan' },
  { id: 'sample-lucas', name: 'Lucas Reed' },
  { id: 'sample-chloe', name: 'Chloe Simmons' },
  { id: 'sample-mason', name: 'Mason Blake' },
]

const POST_COPY = [
  'Just discovered Nexus Chat and the encrypted messaging is a game changer.',
  'Anyone else loving the dark theme? So much easier on the eyes at night.',
  'Group calls have been rock solid all week. Really smooth audio.',
  'Finally a chat app where my privacy actually feels respected.',
  'Voice notes are so handy for quick updates with the team.',
  'Sharing files in chat is quick and clean — no more email attachments.',
  'Started a reading group on here and the threaded replies are perfect.',
  'Weekend hiking photos incoming. The media preview looks sharp.',
  'Set up a study group for my course and the group chat keeps everyone on track.',
  'Morning coffee and catching up on the feed. A great way to start the day.',
]

const COMMENT_COPY = [
  'Love this!',
  'So true.',
  'Great to hear!',
  'Nice one 🙌',
  'Could not agree more.',
  'Thanks for sharing!',
]

const REACTIONS = ['👍', '❤️', '😂', '🎉', '🔥']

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

function buildComments(rng, post, end) {
  const createdMs = new Date(post.createdAt).getTime()
  const window = Math.max(MINUTE, end - createdMs)
  const count = Math.floor(rng() * 3) // 0, 1 or 2 comments
  const comments = []
  for (let i = 0; i < count; i += 1) {
    const author = ACCOUNTS[Math.floor(rng() * ACCOUNTS.length)]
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
    const account = ACCOUNTS[Math.floor(rng() * ACCOUNTS.length)]
    // Each slot owns an equal slice of the day and the post sits near its
    // centre; the small jitter breaks the regular cadence without letting the
    // posts bunch up, so they stay evenly spread across the whole day.
    const fraction = (slot + 0.5 + (rng() - 0.5) * 0.5) / perDay
    const at = Math.round(dayStart + fraction * span)
    const createdAt = new Date(Math.min(at, end)).toISOString()
    const post = {
      id: `sample-post-${key}-${slot + 1}`,
      userId: account.id,
      userName: account.name,
      userAvatar: null,
      content: POST_COPY[Math.floor(rng() * POST_COPY.length)],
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
    post.comments = buildComments(rng, post, end)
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

  const account = ACCOUNTS[Math.floor(rng() * ACCOUNTS.length)]
  const createdAt = new Date(at).toISOString()
  const post = {
    id: `sample-post-${at}-${Math.floor(rng() * 16777216)}`,
    userId: account.id,
    userName: account.name,
    userAvatar: null,
    content: POST_COPY[Math.floor(rng() * POST_COPY.length)],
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
  post.comments = buildComments(rng, post, end)
  return post
}
