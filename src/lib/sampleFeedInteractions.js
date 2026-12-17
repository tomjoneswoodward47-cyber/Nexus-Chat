import { isReactionEmoji } from './emoji.js'

const clonePost = (post) => ({ ...post, media: post.media || [], reactions: { ...(post.reactions || {}) }, reactedBy: { ...(post.reactedBy || {}) }, comments: (post.comments || []).map((comment) => ({ ...comment, replies: comment.replies || [] })) })

export function setSampleReaction(posts, { postId, userId, emoji }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const key = String(userId)
    if (!isReactionEmoji(emoji)) return post
    const previous = next.reactedBy[key]
    if (previous) {
      next.reactions[previous] = Math.max(0, (next.reactions[previous] || 1) - 1)
      if (!next.reactions[previous]) delete next.reactions[previous]
    }
    if (emoji && previous !== emoji) {
      next.reactions[emoji] = (next.reactions[emoji] || 0) + 1
      next.reactedBy[key] = emoji
    } else {
      delete next.reactedBy[key]
    }
    return next
  })
}

export function addSampleComment(posts, { postId, content, author, now = Date.now(), parentId = null }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const comment = {
      id: `sample-comment-${now}-${Math.random().toString(36).slice(2, 8)}`,
      userId: author?.id || 'sample-you',
      userName: author?.name || 'You',
      userAvatar: author?.avatarUrl || null,
      parentId,
      content,
      status: 'active',
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      edited: false,
      reactions: {},
      reactedBy: {},
      replies: [],
    }
    if (parentId) {
      const appendReply = (comments) => comments.map((entry) => entry.id === parentId
        ? { ...entry, replies: [...(entry.replies || []), comment] }
        : { ...entry, replies: appendReply(entry.replies || []) })
      next.comments = appendReply(next.comments)
    } else {
      next.comments = [...next.comments, comment]
    }
    return next
  })
}

export function updateSampleComment(posts, { postId, commentId, content, now = Date.now() }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const update = (comments) => comments.map((comment) => comment.id === commentId
      ? { ...comment, content, edited: true, updatedAt: new Date(now).toISOString() }
      : { ...comment, replies: update(comment.replies || []) })
    next.comments = update(next.comments)
    return next
  })
}

export function deleteSampleComment(posts, { postId, commentId }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const remove = (comments) => comments
      .filter((comment) => comment.id !== commentId)
      .map((comment) => ({ ...comment, replies: remove(comment.replies || []) }))
    next.comments = remove(next.comments)
    return next
  })
}

export function setSampleCommentReaction(posts, { postId, commentId, userId, emoji }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const update = (comments) => comments.map((comment) => comment.id === commentId
      ? setSampleReaction([comment], { postId: comment.id, userId, emoji })[0]
      : { ...comment, replies: update(comment.replies || []) })
    next.comments = update(next.comments)
    return next
  })
}

export function setSamplePostStatus(posts, { postId, status }) {
  return posts.map((post) => post.id === postId ? { ...post, status } : post)
}

export function setSampleCommentStatus(posts, { postId, commentId, status }) {
  return posts.map((post) => {
    if (post.id !== postId) return post
    const next = clonePost(post)
    const update = (comments) => comments.map((comment) => comment.id === commentId
      ? { ...comment, status }
      : { ...comment, replies: update(comment.replies || []) })
    next.comments = update(next.comments)
    return next
  })
}

export function deleteSamplePost(posts, { postId }) {
  return posts.filter((post) => post.id !== postId)
}
