// Generic sample feed for the Feeds page. When the live feed is empty — or the
// database is unavailable — the page shows these posts so the surface always
// looks alive and keeps updating.
//
// The module is dependency-free so the Node test runner can import it directly
// and the browser bundle stays small. The generator is deterministic for a
// given seed: the same seed always picks the same accounts and copy, so the
// "random" assignment is verifiable. Timestamps are always placed inside the
// window from 23 January 2024 up to the current date.

// The baseline sample feed seeds two full Feed pages (the Feed shows 7–10 posts
// per page), so page navigation works out of the box before any new posts are
// auto-created on top of it.
export const SAMPLE_FEED_COUNT = 16

// The oldest possible sample post: 23 January 2024 (UTC).
export const SAMPLE_FEED_EARLIEST = Date.UTC(2024, 0, 23, 0, 0, 0)

const MINUTE = 60000
const HOUR = 3600000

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
    // Clamp so a comment never lands after the feed's "now", even when a post is
    // created right at the window edge (auto-created posts are stamped at now).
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

// Builds SAMPLE_FEED_COUNT posts (newest first, matching the live feed
// ordering) with timestamps that span 23 January 2024 to now. Authors and copy
// are drawn from the pools with repetition, so the count can exceed the pool
// size while still reproducing exactly for a given seed.
export function createSampleFeeds({ now = Date.now(), seed = now } = {}) {
  const rng = mulberry32(seed)
  const end = Math.max(Number(now) || Date.now(), SAMPLE_FEED_EARLIEST)
  const count = Math.max(1, Math.floor(SAMPLE_FEED_COUNT))

  // The oldest post sits on the 23 January 2024 floor and the newest lands a few
  // minutes before now; the posts in between are spread evenly across the window
  // so their ages step down one page at a time.
  const oldest = Math.min(end, SAMPLE_FEED_EARLIEST + Math.floor(rng() * 6 * HOUR))
  const newest = Math.max(oldest, end - (2 * MINUTE + Math.floor(rng() * 88 * MINUTE)))
  const range = Math.max(1, newest - oldest)

  const posts = []
  for (let index = 0; index < count; index += 1) {
    const account = ACCOUNTS[Math.floor(rng() * ACCOUNTS.length)]
    // index 0 is the oldest; the last index lands on `newest`.
    const fraction = count === 1 ? 1 : index / (count - 1)
    const createdAt = new Date(Math.round(oldest + range * fraction)).toISOString()
    const post = {
      id: `sample-post-${index + 1}`,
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
    posts.push(post)
  }

  // Newest first, matching the live feed's created_at descending order.
  return posts.reverse()
}

// A single freshly auto-created sample post, stamped at `now`. The Feeds page
// appends these to its persistent history rather than replacing the list, so
// every auto-created post stays in the feed for the life of the session and
// beyond. The id encodes the timestamp plus a seed-derived suffix, so posts
// created at the same millisecond still get distinct, stable ids.
export function createSamplePost({ now = Date.now(), seed = now } = {}) {
  const rng = mulberry32(seed)
  const account = ACCOUNTS[Math.floor(rng() * ACCOUNTS.length)]
  const at = Math.max(SAMPLE_FEED_EARLIEST, Math.round(Number(now) || Date.now()))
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
  post.comments = buildComments(rng, post, at)
  return post
}
