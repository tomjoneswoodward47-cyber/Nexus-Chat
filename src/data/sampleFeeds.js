import { REACTION_EMOJIS } from '../lib/emoji.js'

export const SAMPLE_FEED_DAYS = 30
export const SAMPLE_FEED_MIN_PER_DAY = 2
export const SAMPLE_FEED_MAX_PER_DAY = 4
export const SAMPLE_FEED_RECENT_DAYS = 7

const AUTHORS = [
  { id: 'sample-a', name: 'Maya Chen', avatarUrl: null, language: 'English' },
  { id: 'sample-b', name: 'Mateo Rivera', avatarUrl: null, language: 'Spanish' },
  { id: 'sample-c', name: 'Amina Diallo', avatarUrl: null, language: 'French' },
  { id: 'sample-d', name: 'Kenji Sato', avatarUrl: null, language: 'Japanese' },
]

const POSTS = [
  'A good morning starts with a fresh idea and a little curiosity.',
  'Sharing the highlights from today — what made you smile?',
  'Small progress is still progress. Keep building.',
  'What has everyone been listening to lately?',
  'Today’s view was worth slowing down for.',
  'A quick reminder to take a break and reconnect.',
  'Learning something new every day is a beautiful habit.',
  'What are you looking forward to this week?',
]

function seededRandom(seed) {
  let value = Math.abs(Number(seed) || 1) % 2147483647
  return () => {
    value = (value * 16807) % 2147483647
    return (value - 1) / 2147483646
  }
}

function createPost({ now, seed, index = 0 }) {
  const rng = seededRandom(seed + index)
  const author = AUTHORS[Math.floor(rng() * AUTHORS.length)]
  const content = POSTS[Math.floor(rng() * POSTS.length)]
  const at = Math.max(0, now - Math.floor(rng() * 7 * 86400000) - Math.floor(rng() * 86400000))
  const reactions = {}
  REACTION_EMOJIS.slice(0, 4).forEach((emoji, emojiIndex) => {
    const count = (Math.floor(rng() * 12) + emojiIndex) % 9
    if (count > 0) reactions[emoji] = count
  })
  const createdAt = new Date(at).toISOString()
  return {
    id: `sample-post-${seed}-${index}`,
    userId: author.id,
    userName: author.name,
    userAvatar: author.avatarUrl,
    content,
    language: author.language,
    media: [],
    status: 'active',
    isAdminPost: index % 9 === 0,
    createdAt,
    updatedAt: createdAt,
    edited: false,
    reactions,
    reactedBy: {},
    comments: [],
  }
}

export function createSampleFeeds({ now = Date.now(), seed = now } = {}) {
  return Array.from({ length: 18 }, (_, index) => createPost({ now, seed, index }))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export function createSamplePost({ now = Date.now(), seed = now } = {}) {
  return createPost({ now, seed, index: Math.floor(seededRandom(seed)() * 100000) })
}
