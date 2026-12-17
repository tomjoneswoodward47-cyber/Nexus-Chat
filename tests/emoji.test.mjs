import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  EMOJI_CATEGORIES,
  EMOJI_PICKER_CONFIG,
  REACTION_EMOJIS,
  emojiCatalog,
  isReactionEmoji,
  searchEmojis,
} from '../src/lib/emoji.js'
import { REACTIONS } from '../src/lib/chatProtocol.js'

// These modules are the two downstream surfaces that must stay in lockstep with
// the shared catalogue; reading their source lets us assert they delegate to
// `lib/emoji.js` rather than re-declaring a divergent set.
const feedsSource = fs.readFileSync(new URL('../src/lib/feeds.js', import.meta.url), 'utf8')

test('the shared reaction set is a curated, non-empty list kept inside the catalogue', () => {
  assert.ok(Array.isArray(REACTION_EMOJIS))
  assert.ok(REACTION_EMOJIS.length >= 6, 'at least the classic reaction set is offered')
  assert.equal(new Set(REACTION_EMOJIS).size, REACTION_EMOJIS.length, 'no duplicates in the quick set')

  const catalog = new Set(emojiCatalog())
  for (const emoji of REACTION_EMOJIS) {
    assert.ok(catalog.has(emoji), `${emoji} must exist in the full picker catalogue`)
  }
})

test('chat and the feed resolve to the exact same reaction emoji array', () => {
  // Same reference, not merely equal contents — one source of truth.
  assert.equal(REACTIONS, REACTION_EMOJIS)
  assert.deepEqual(REACTIONS, REACTION_EMOJIS)
})

test('feeds.js builds its reaction set from the shared module', () => {
  assert.match(feedsSource, /import\s*\{\s*REACTION_EMOJIS,\s*isReactionEmoji\s*\}\s*from\s*'\.\/emoji\.js'/)
  assert.match(feedsSource, /FEED_REACTION_EMOJIS\s*=\s*REACTION_EMOJIS/)
})

test('the picker catalogue is well formed and de-duplicated', () => {
  assert.ok(EMOJI_CATEGORIES.length >= 4, 'several categories are offered')
  for (const category of EMOJI_CATEGORIES) {
    assert.ok(category.name, 'a category has a name')
    assert.ok(category.icon, `${category.name} has a tab icon`)
    assert.ok(Array.isArray(category.emojis) && category.emojis.length, `${category.name} has emojis`)
    for (const emoji of category.emojis) {
      assert.equal(typeof emoji.char, 'string')
      assert.ok(emoji.char.trim().length > 0, 'a catalogue entry carries a real emoji character')
      assert.ok(typeof emoji.name === 'string' && emoji.name.length > 0, 'a catalogue entry is searchable')
    }
  }
  const catalog = emojiCatalog()
  assert.equal(catalog.length, new Set(catalog).size, 'the flattened catalogue has no duplicate characters')
})

test('the picker sizing tokens are shared, non-empty class strings', () => {
  for (const key of ['gridClass', 'emojiTextClass', 'emojiButtonClass', 'quickReactionTextClass']) {
    assert.ok(typeof EMOJI_PICKER_CONFIG[key] === 'string' && EMOJI_PICKER_CONFIG[key].length, `${key} is set`)
  }
})

test('emoji search is keyword-based and falls back to a category on an empty query', () => {
  assert.equal(searchEmojis(''), null, 'an empty query falls back to the active category')
  assert.equal(searchEmojis('   '), null)

  const hearts = searchEmojis('heart')
  assert.ok(Array.isArray(hearts) && hearts.length > 0)
  assert.ok(hearts.every((emoji) => emoji.name.includes('heart')))

  assert.deepEqual(searchEmojis('zzzznotanemoji'), [], 'an unmatched query yields an empty list')
})

test('isReactionEmoji accepts exactly the shared catalogue and rejects strays', () => {
  for (const emoji of emojiCatalog()) {
    assert.equal(isReactionEmoji(emoji), true, `${emoji} is a catalogue emoji and must be accepted`)
  }
  // The inline quick set is a subset, so it must always pass too.
  for (const emoji of REACTION_EMOJIS) {
    assert.equal(isReactionEmoji(emoji), true)
  }
  for (const stray of ['', '🦄', 'not-an-emoji', '👍👍', '🏳️‍🌈', null, undefined, 42, {}]) {
    assert.equal(isReactionEmoji(stray), false, `${String(stray)} must not pass as a reaction`)
  }
})

test('the feed guards reactions on both the read and the write path', () => {
  // The live feed must filter strays out of stored rows and refuse to write them.
  assert.match(feedsSource, /import\s*\{\s*REACTION_EMOJIS,\s*isReactionEmoji\s*\}\s*from\s*'\.\/emoji\.js'/)
  assert.match(feedsSource, /if\s*\(!isReactionEmoji\(row\.reaction\)\)\s*continue/)
  assert.match(feedsSource, /if\s*\(!isReactionEmoji\(emoji\)\)\s*throw new Error/)
})

