// Local interaction layer for the built-in sample feed. When the live database
// feed is unavailable the Feeds page shows sample posts; this module gives those
// posts the same three core actions as the live feed — commenting (add, edit,
// delete, reply with nesting), reacting and moderation — by returning a new
// posts array. It is fully pure (no React, no DOM, no Supabase) so the exact
// mutations can be unit tested in Node and reused by the page.
//
// Every function returns a new array without mutating the input, and only the
// touched post/comment is cloned, so React re-renders efficiently and the same
// helpers can be reused by any surface that renders sample posts.

import { isReactionEmoji } from './emoji.js'

const idOf = (value) => String(value ?? '')

// Removes zero/empty reaction tallies so a cleared reaction leaves no residue.
function pruneCounts(counts) {
  const next = {}
  for (const [emoji, count] of Object.entries(counts || {})) {
    if (count > 0) next[emoji] = count
  }
  return next
}

// Applies a reaction for `userId` on a { reactions, reactedBy } pair. Passing the
// emoji the user already reacted with toggles it off, matching the chat message
// reaction behaviour; passing a new emoji switches their reaction.
export function applyReaction({ reactions = {}, reactedBy = {} }, userId, emoji) {
  const key = idOf(userId)
  const counts = { ...reactions }
  const byUser = { ...reactedBy }
  const previous = byUser[key]
  const removing = !emoji || previous === emoji
  // A recorded reaction must be one the shared picker can produce. A stray value
  // is ignored so a sample post never carries an out-of-set reaction, matching
  // the live feed's write guard.
  if (!removing && !isReactionEmoji(emoji)) return { reactions, reactedBy }
  if (previous) counts[previous] = (counts[previous] || 1) - 1
  if (removing) {
    delete byUser[key]
  } else {
    counts[emoji] = (counts[emoji] || 0) + 1
    byUser[key] = emoji
  }
  return { reactions: pruneCounts(counts), reactedBy: byUser }
}

function updatePost(posts, postId, updater) {
  if (!Array.isArray(posts)) return []
  const target = idOf(postId)
  let changed = false
  const next = posts.map((post) => {
    if (idOf(post?.id) !== target) return post
    const updated = updater(post)
    if (updated !== post) changed = true
    return updated
  })
  return changed ? next : posts
}

// Transforms the comment with `commentId` wherever it sits in the tree, leaving
// every untouched comment (and the array identity when nothing matched) intact.
function mapComments(comments, commentId, updater) {
  if (!Array.isArray(comments) || !comments.length) return comments
  const target = idOf(commentId)
  let changed = false
  const next = comments.map((comment) => {
    if (idOf(comment?.id) === target) {
      changed = true
      return updater(comment)
    }
    if (Array.isArray(comment?.replies) && comment.replies.length) {
      const replies = mapComments(comment.replies, commentId, updater)
      if (replies !== comment.replies) {
        changed = true
        return { ...comment, replies }
      }
    }
    return comment
  })
  return changed ? next : comments
}

function removeComment(comments, commentId) {
  if (!Array.isArray(comments) || !comments.length) return comments
  const target = idOf(commentId)
  const next = []
  let changed = false
  for (const comment of comments) {
    if (idOf(comment?.id) === target) {
      changed = true
      continue
    }
    if (Array.isArray(comment?.replies) && comment.replies.length) {
      const replies = removeComment(comment.replies, commentId)
      if (replies !== comment.replies) {
        changed = true
        next.push({ ...comment, replies })
        continue
      }
    }
    next.push(comment)
  }
  return changed ? next : comments
}

// Appends a reply under its parent comment at any depth.
function insertReply(comments, parentId, reply) {
  const target = idOf(parentId)
  let inserted = false
  const next = comments.map((comment) => {
    if (idOf(comment?.id) === target) {
      inserted = true
      return { ...comment, replies: [...(comment.replies || []), reply] }
    }
    if (Array.isArray(comment?.replies) && comment.replies.length) {
      const replies = insertReply(comment.replies, parentId, reply)
      if (replies !== comment.replies) {
        inserted = true
        return { ...comment, replies }
      }
    }
    return comment
  })
  return inserted ? next : null
}

// Sets or toggles the viewer's reaction on a post. Returns a new posts array.
export function setSampleReaction(posts, { postId, userId, emoji }) {
  return updatePost(posts, postId, (post) => ({
    ...post,
    ...applyReaction(post, userId, emoji),
  }))
}

// Sets or toggles the viewer's reaction on a comment (at any nesting depth).
export function setSampleCommentReaction(posts, { postId, commentId, userId, emoji }) {
  return updatePost(posts, postId, (post) => {
    const comments = mapComments(post.comments, commentId, (comment) => ({
      ...comment,
      ...applyReaction(comment, userId, emoji),
    }))
    return comments === post.comments ? post : { ...post, comments }
  })
}

// Adds a comment (or a nested reply when `parentId` is set) authored by the
// signed-in member. Returns a new posts array; a blank comment is ignored.
export function addSampleComment(posts, { postId, parentId = null, content, author, now = Date.now() }) {
  const text = String(content ?? '').trim()
  if (!text) return posts
  const at = new Date(now).toISOString()
  const comment = {
    id: `sample-comment-${now}-${Math.random().toString(36).slice(2, 8)}`,
    userId: idOf(author?.id) || 'sample-viewer',
    userName: author?.name || 'You',
    userAvatar: author?.avatarUrl || null,
    parentId: parentId ? idOf(parentId) : null,
    content: text,
    status: 'active',
    createdAt: at,
    updatedAt: at,
    edited: false,
    reactions: {},
    reactedBy: {},
    replies: [],
  }
  return updatePost(posts, postId, (post) => {
    const comments = Array.isArray(post.comments) ? post.comments : []
    if (!parentId) return { ...post, comments: [...comments, comment] }
    const withReply = insertReply(comments, parentId, comment)
    return withReply ? { ...post, comments: withReply } : post
  })
}

// Edits a comment's text, flagging it as edited.
export function updateSampleComment(posts, { postId, commentId, content, now = Date.now() }) {
  const text = String(content ?? '').trim()
  if (!text) return posts
  return updatePost(posts, postId, (post) => {
    const comments = mapComments(post.comments, commentId, (comment) => ({
      ...comment,
      content: text,
      edited: true,
      updatedAt: new Date(now).toISOString(),
    }))
    return comments === post.comments ? post : { ...post, comments }
  })
}

// Deletes a comment and, with it, any replies nested beneath it.
export function deleteSampleComment(posts, { postId, commentId }) {
  return updatePost(posts, postId, (post) => {
    const comments = removeComment(post.comments, commentId)
    return comments === post.comments ? post : { ...post, comments }
  })
}

// Applies a moderation status ('active' | 'hidden' | 'removed') to a comment.
export function setSampleCommentStatus(posts, { postId, commentId, status }) {
  return updatePost(posts, postId, (post) => {
    const comments = mapComments(post.comments, commentId, (comment) => ({ ...comment, status }))
    return comments === post.comments ? post : { ...post, comments }
  })
}

// Applies a moderation status to a whole post.
export function setSamplePostStatus(posts, { postId, status }) {
  return updatePost(posts, postId, (post) => ({ ...post, status }))
}

// Removes a post from the feed entirely.
export function deleteSamplePost(posts, { postId }) {
  if (!Array.isArray(posts)) return []
  const target = idOf(postId)
  const next = posts.filter((post) => idOf(post?.id) !== target)
  return next.length === posts.length ? posts : next
}
