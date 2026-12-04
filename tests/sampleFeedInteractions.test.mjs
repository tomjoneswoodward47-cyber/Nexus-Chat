import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addSampleComment,
  applyReaction,
  deleteSampleComment,
  deleteSamplePost,
  setSampleCommentReaction,
  setSampleCommentStatus,
  setSamplePostStatus,
  setSampleReaction,
  updateSampleComment,
} from '../src/lib/sampleFeedInteractions.js'

const NOW = 1_800_000_000_000

// A minimal two-post fixture with one top-level comment so the nested-reply and
// comment-mutation helpers have something to walk.
function fixture() {
  return [
    {
      id: 'p1',
      userName: 'Ada',
      status: 'active',
      reactions: { '👍': 2 },
      reactedBy: { 'other-user': '👍' },
      comments: [
        {
          id: 'c1',
          userId: 'u1',
          status: 'active',
          content: 'first',
          reactions: {},
          reactedBy: {},
          replies: [],
        },
      ],
    },
    {
      id: 'p2',
      userName: 'Grace',
      status: 'active',
      reactions: {},
      reactedBy: {},
      comments: [],
    },
  ]
}

test('applyReaction toggles off the same emoji, switches on a new one and prunes counts', () => {
  const base = { reactions: { '👍': 1 }, reactedBy: { me: '👍' } }

  // Same emoji again → toggle off, tallies pruned.
  assert.deepEqual(applyReaction(base, 'me', '👍'), { reactions: {}, reactedBy: {} })

  // A different emoji → switch; the previous tally is decremented.
  const switched = applyReaction(base, 'me', '❤️')
  assert.deepEqual(switched.reactedBy, { me: '❤️' })
  assert.deepEqual(switched.reactions, { '❤️': 1 })

  // Fresh reaction on an unre actioned post.
  const added = applyReaction({ reactions: {}, reactedBy: {} }, 'me', '😂')
  assert.deepEqual(added, { reactions: { '😂': 1 }, reactedBy: { me: '😂' } })

  // An empty emoji clears the viewer's reaction without leaving residue.
  assert.deepEqual(applyReaction(base, 'me', ''), { reactions: {}, reactedBy: {} })
})

test('setSampleReaction updates only the target post and leaves the rest identical', () => {
  const posts = fixture()
  const next = setSampleReaction(posts, { postId: 'p1', userId: 'me', emoji: '🔥' })

  assert.notEqual(next, posts, 'a new array is returned')
  assert.equal(next[1], posts[1], 'the untouched post keeps its identity')
  assert.equal(next[0].reactions['🔥'], 1)
  assert.equal(next[0].reactedBy.me, '🔥')
  // Original is not mutated.
  assert.deepEqual(posts[0].reactions, { '👍': 2 })
})

test('setSampleReaction toggles the viewer reaction off when the same emoji is chosen again', () => {
  const posts = fixture()
  const on = setSampleReaction(posts, { postId: 'p1', userId: 'me', emoji: '👍' })
  assert.equal(on[0].reactions['👍'], 3)
  const off = setSampleReaction(on, { postId: 'p1', userId: 'me', emoji: '👍' })
  assert.equal(off[0].reactions['👍'], 2)
  assert.equal(off[0].reactedBy.me, undefined)
})

test('addSampleComment appends a top-level comment and ignores blank input', () => {
  const posts = fixture()
  const author = { id: 'me', name: 'You', avatarUrl: null }
  const next = addSampleComment(posts, { postId: 'p1', content: '  nice post  ', author, now: NOW })

  assert.equal(next[0].comments.length, 2)
  const added = next[0].comments[1]
  assert.equal(added.content, 'nice post', 'content is trimmed')
  assert.equal(added.userId, 'me')
  assert.equal(added.userName, 'You')
  assert.equal(added.parentId, null)
  assert.equal(added.status, 'active')
  assert.equal(added.edited, false)
  assert.deepEqual(added.replies, [])

  // Blank comments are a no-op — the same array is returned.
  assert.equal(addSampleComment(posts, { postId: 'p1', content: '   ', author, now: NOW }), posts)
})

test('addSampleComment nests replies under a parent at any depth', () => {
  const posts = fixture()
  const author = { id: 'me', name: 'You' }
  const withReply = addSampleComment(posts, { postId: 'p1', parentId: 'c1', content: 'reply', author, now: NOW })
  assert.equal(withReply[0].comments.length, 1, 'the reply does not become a top-level comment')
  const reply = withReply[0].comments[0].replies[0]
  assert.equal(reply.content, 'reply')
  assert.equal(reply.parentId, 'c1')

  // Reply to the reply — still nested, not flattened.
  const deeper = addSampleComment(withReply, { postId: 'p1', parentId: reply.id, content: 'deeper', author, now: NOW + 1 })
  assert.equal(deeper[0].comments[0].replies[0].replies.length, 1)
  assert.equal(deeper[0].comments[0].replies[0].replies[0].content, 'deeper')

  // A reply to a missing parent is ignored.
  assert.equal(addSampleComment(posts, { postId: 'p1', parentId: 'nope', content: 'x', author, now: NOW }), posts)
})

test('updateSampleComment edits in place (even nested) and flags the edit', () => {
  const posts = fixture()
  const edited = updateSampleComment(posts, { postId: 'p1', commentId: 'c1', content: 'updated', now: NOW + 5 })
  assert.equal(edited[0].comments[0].content, 'updated')
  assert.equal(edited[0].comments[0].edited, true)
  assert.equal(edited[0].comments[0].updatedAt, new Date(NOW + 5).toISOString())
  // Untouched post keeps identity.
  assert.equal(edited[1], posts[1])

  // Blank edits are ignored.
  assert.equal(updateSampleComment(posts, { postId: 'p1', commentId: 'c1', content: '', now: NOW }), posts)
})

test('deleteSampleComment removes the comment and everything nested beneath it', () => {
  const posts = fixture()
  const author = { id: 'me', name: 'You' }
  const withReply = addSampleComment(posts, { postId: 'p1', parentId: 'c1', content: 'reply', author, now: NOW })
  assert.equal(withReply[0].comments[0].replies.length, 1)

  const deleted = deleteSampleComment(withReply, { postId: 'p1', commentId: 'c1' })
  assert.equal(deleted[0].comments.length, 0, 'the parent and its replies are gone together')
  assert.equal(deleted[1], withReply[1], 'the other post is untouched')

  // Deleting a missing comment is a no-op.
  assert.equal(deleteSampleComment(posts, { postId: 'p1', commentId: 'ghost' }), posts)
})

test('comment reactions and moderation work at any nesting depth', () => {
  const posts = fixture()
  const author = { id: 'me', name: 'You' }
  const withReply = addSampleComment(posts, { postId: 'p1', parentId: 'c1', content: 'reply', author, now: NOW })
  const replyId = withReply[0].comments[0].replies[0].id

  const reacted = setSampleCommentReaction(withReply, { postId: 'p1', commentId: replyId, userId: 'me', emoji: '❤️' })
  assert.equal(reacted[0].comments[0].replies[0].reactions['❤️'], 1)
  assert.equal(reacted[0].comments[0].replies[0].reactedBy.me, '❤️')

  const hidden = setSampleCommentStatus(reacted, { postId: 'p1', commentId: replyId, status: 'hidden' })
  assert.equal(hidden[0].comments[0].replies[0].status, 'hidden')
  // The top-level comment is untouched.
  assert.equal(hidden[0].comments[0].status, 'active')
})

test('post-level moderation and deletion update only the target post', () => {
  const posts = fixture()
  const hidden = setSamplePostStatus(posts, { postId: 'p1', status: 'hidden' })
  assert.equal(hidden[0].status, 'hidden')
  assert.equal(hidden[0].content, posts[0].content, 'only the status changed')
  assert.equal(hidden[1], posts[1])

  const deleted = deleteSamplePost(posts, { postId: 'p1' })
  assert.deepEqual(deleted.map((post) => post.id), ['p2'])
  assert.equal(deleteSamplePost(posts, { postId: 'ghost' }), posts, 'a missing id is a no-op')
})

test('every helper returns a new array and never mutates its input', () => {
  const posts = fixture()
  const snapshot = JSON.stringify(posts)

  setSampleReaction(posts, { postId: 'p1', userId: 'me', emoji: '🎉' })
  addSampleComment(posts, { postId: 'p1', content: 'hi', author: { id: 'me', name: 'You' }, now: NOW })
  updateSampleComment(posts, { postId: 'p1', commentId: 'c1', content: 'x', now: NOW })
  deleteSampleComment(posts, { postId: 'p1', commentId: 'c1' })
  setSamplePostStatus(posts, { postId: 'p1', status: 'removed' })
  deleteSamplePost(posts, { postId: 'p1' })

  assert.equal(JSON.stringify(posts), snapshot, 'the source posts array is untouched')
})
