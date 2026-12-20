import { lazy, Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HeartIcon,
  ChatBubbleOvalLeftEllipsisIcon,
  ShareIcon,
  XMarkIcon,
  PaperAirplaneIcon,
  LinkIcon,
  CheckIcon,
  PencilSquareIcon,
  TrashIcon,
  PhotoIcon,
  VideoCameraIcon,
  EllipsisHorizontalIcon,
  FlagIcon,
  NoSymbolIcon,
} from '@heroicons/react/24/solid'
import Avatar from '../components/chat/Avatar'
import FeedTimestamp from '../components/FeedTimestamp'
import ReportDialog from '../components/ReportDialog'
import { SegmentedControl } from '../components/ui/Widgets'
import { useAuth } from '../lib/authContextState'
import { useNow } from '../lib/useNow'
import { blockUser } from '../lib/moderation'
import { createChat, getChats, sendChatMessage, getContacts, searchUserByNexusId } from '../lib/persistence'
const UniversalEmojiPicker = lazy(() => import('../components/chat/UniversalEmojiPicker'))
const CameraCapture = lazy(() => import('../components/chat/CameraCapture'))
import {
  listFeed,
  createFeedPost,
  updateFeedPost,
  deleteFeedPost,
  createFeedComment,
  updateFeedComment,
  deleteFeedComment,
  setFeedReaction,
  setFeedCommentReaction,
  setFeedPostStatus,
  setFeedCommentStatus,
  uploadFeedMedia,
  subscribeFeed,
  FEED_REACTION_EMOJIS,
  isFeedAvailable,
} from '../lib/feeds'
import { FEED_COMMENT_MAX_LENGTH, FEED_POST_MAX_LENGTH } from '../lib/feedContent'
import { EMOJI_PICKER_CONFIG } from '../lib/emoji'
import { DEFAULT_FEED_TIMEFRAME, FEED_TIMEFRAMES, filterFeedsByTimeframe, readStoredFeedTimeframe, resolveTimeframe, storeFeedTimeframe } from '../lib/feedTimeframe'
import { FEED_PAGE_SIZE, clampPageIndex, feedPagePosition, paginateFeeds, sortFeedsByDateDesc } from '../lib/feedPagination'
import { useMediaUrl } from '../hooks/useMediaUrl'
import {
  addSampleComment,
  deleteSampleComment,
  deleteSamplePost,
  setSampleCommentReaction,
  setSampleCommentStatus,
  setSamplePostStatus,
  setSampleReaction,
  updateSampleComment,
} from '../lib/sampleFeedInteractions'
import { ensureDailyBatch, loadSampleHistory, writeSampleHistory } from '../lib/sampleFeedHistory'
import { createSamplePost } from '../data/sampleFeeds'
import { isFeedCacheUsable, mergeFeedPosts, readFeedCache, writeFeedCache } from '../lib/feedCache'
import { countryFlag, countryName } from '../lib/country'

const MEDIA_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/x-msvideo,.jpg,.jpeg,.png,.gif,.webp,.mp4,.mov,.avi'
const MAX_MEDIA = 10

// Compact labels for the timeframe filter control, derived from the single
// source of truth in src/lib/feedTimeframe.js. The control has to stay on one
// line on a phone, so "Past 24 hours" would not do; the "Active:" chip beside
// it always prints the full label, and any timeframe added later falls back to
// its own label rather than disappearing.
const TIMEFRAME_SHORT_LABELS = { all: 'All', day: '24h', week: 'Week', month: 'Month', year: 'Year' }
const FEED_TIMEFRAME_SHORTCUTS = FEED_TIMEFRAMES.map((option) => ({
  id: option.id,
  label: TIMEFRAME_SHORT_LABELS[option.id] || option.label,
}))

// How often to check for a new day's generated batch while the preview is
// open. The check is idempotent, so a tick that finds today's posts already
// present changes nothing.
const SAMPLE_DAY_CHECK_MS = 10 * 60 * 1000
const SAMPLE_WRITE_DEBOUNCE_MS = 300

// Third-party share destinations. Each entry turns a post's deep link and its
// share text into the platform's compose/intent URL, so the same post can be
// shared to any of them without per-platform special casing in the modal.
const SHARE_PLATFORMS = [
  { id: 'x', label: 'X', build: (url, text) => `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}` },
  { id: 'facebook', label: 'Facebook', build: (url) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
  { id: 'whatsapp', label: 'WhatsApp', build: (url, text) => `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}` },
  { id: 'telegram', label: 'Telegram', build: (url, text) => `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}` },
  { id: 'linkedin', label: 'LinkedIn', build: (url) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}` },
  { id: 'reddit', label: 'Reddit', build: (url, text) => `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(text)}` },
  { id: 'email', label: 'Email', build: (url, text) => `mailto:?subject=${encodeURIComponent('Shared from Nexus Chat')}&body=${encodeURIComponent(`${text}\n\n${url}`)}` },
]

// Feed media can be a Supabase signed URL or an `r2://` reference for large
// files; both resolve to a usable source here.
function GridMedia({ item, index }) {
  const url = useMediaUrl(item.url)
  if (!url) return <div className="min-h-[120px] w-full animate-pulse bg-muted" />
  return item.type === 'video' ? (
    <video src={url} controls playsInline preload="metadata" className="max-h-[420px] w-full bg-black object-contain" />
  ) : (
    <img src={url} alt={item.name || `Post media ${index + 1}`} loading="lazy" className="max-h-[420px] w-full object-cover" />
  )
}

function ComposerMedia({ item }) {
  const url = useMediaUrl(item.url)
  if (!url) return <div className="h-24 w-full animate-pulse bg-muted" />
  return item.type === 'video' ? (
    <video src={url} className="h-24 w-full object-cover" muted />
  ) : (
    <img src={url} alt="" className="h-24 w-full object-cover" />
  )
}

function MediaGrid({ media }) {
  if (!media?.length) return null
  return (
    <div className={`grid gap-1 px-4 pb-3 sm:px-5 ${media.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
      {media.map((item, index) => (
        <div key={`${item.url}-${index}`} className="overflow-hidden rounded-xl border border-border bg-black/5">
          <GridMedia item={item} index={index} />
        </div>
      ))}
    </div>
  )
}

function ReactionSummary({ reactions, reactedBy, userId }) {
  const entries = Object.entries(reactions || {}).filter(([, count]) => count > 0)
  if (!entries.length) return null
  const mine = reactedBy?.[String(userId)]
  return (
    <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span className="flex items-center gap-0.5">
        {entries.map(([emoji, count]) => (
          <span key={emoji} className="rounded-full bg-muted px-1.5 py-0.5 text-xs">{emoji} {count}</span>
        ))}
      </span>
      {mine && <span className="text-xs text-primary">You reacted {mine}</span>}
    </div>
  )
}

// Locates a comment anywhere in a post's nested comment tree, so the viewer's
// current reaction on it can be read before toggling.
function findComment(posts, commentId) {
  const target = String(commentId)
  const walk = (comments) => {
    for (const comment of comments || []) {
      if (String(comment.id) === target) return comment
      const nested = walk(comment.replies)
      if (nested) return nested
    }
    return null
  }
  for (const post of posts || []) {
    const found = walk(post.comments)
    if (found) return found
  }
  return null
}

export default function FeedsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const isAdmin = user?.role === 'admin'
  const feedAvailable = isFeedAvailable()
  // Shared clock so every visible post/comment age refreshes in real time.
  const now = useNow()

  // Cache-first: seed the view from the last known feed for this viewer so a
  // cold load paints instantly, then revalidate in the background. An entry
  // past its usable window is ignored and the loading state shows instead.
  const [initialCache] = useState(() => {
    const entry = user?.id ? readFeedCache(user.id) : null
    return entry && isFeedCacheUsable(entry) ? entry : null
  })

  const [feeds, setFeeds] = useState(() => initialCache?.posts || [])
  const [loading, setLoading] = useState(() => !initialCache)
  // True only while the reader's manual Refresh is in flight, so the button can
  // show progress without swapping the whole feed out for the loading state.
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [contacts, setContacts] = useState([])
  const [usingSamples, setUsingSamples] = useState(() => initialCache?.source === 'samples')
  // Posts that arrived from Realtime but have not been shown yet. They wait
  // behind a "New posts available" control so a live insert never yanks the
  // reader's scroll position.
  const [pendingFeeds, setPendingFeeds] = useState([])
  const [sampleSeed] = useState(() => Date.now())
  const sampleDirtyRef = useRef(false)
  const sampleWriteTimerRef = useRef(null)
  const feedsRef = useRef([])

  // Timeframe filter and page-level post navigation. The chosen timeframe is
  // seeded from and written back to device storage so the applied window
  // persists across navigation and reloads instead of resetting to the default.
  const [timeframe, setTimeframe] = useState(readStoredFeedTimeframe)
  const [pageIndex, setPageIndex] = useState(0)
  // Scroll anchor for the post list, so changing page returns the reader to the
  // top of the new page instead of leaving them mid-scroll.
  const listRef = useRef(null)

  const [composerOpen, setComposerOpen] = useState(false)
  const [composerId, setComposerId] = useState(null)
  const [composerText, setComposerText] = useState('')
  const [composerMedia, setComposerMedia] = useState([])
  const [composerBusy, setComposerBusy] = useState(false)
  const [composerProgress, setComposerProgress] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const fileInputRef = useRef(null)

  const [activeCommentFeedId, setActiveCommentFeedId] = useState(null)
  const [commentInput, setCommentInput] = useState('')
  const [replyInputs, setReplyInputs] = useState({})
  const [activeReplyId, setActiveReplyId] = useState(null)
  const [editingComment, setEditingComment] = useState({ id: null, text: '' })

  const [reactionPickerId, setReactionPickerId] = useState(null)
  const [commentReactionPickerId, setCommentReactionPickerId] = useState(null)
  const [pickerTarget, setPickerTarget] = useState(null)

  const [activeShareFeedId, setActiveShareFeedId] = useState(null)
  const [copiedStatus, setCopiedStatus] = useState(false)
  const [sharedStatus, setSharedStatus] = useState({})
  const [shareError, setShareError] = useState('')
  const [shareNotice, setShareNotice] = useState('')

  const [menuFeedId, setMenuFeedId] = useState(null)
  const [reportTarget, setReportTarget] = useState(null)

  const showSamples = useCallback((reason = '') => {
    sampleDirtyRef.current = false
    setPendingFeeds([])
    const posts = loadSampleHistory({ now: Date.now() })
    setFeeds(posts)
    feedsRef.current = posts
    setUsingSamples(true)
    setLoadError('')
    setNotice(reason ? `Community preview is active. ${reason}` : 'Community preview is active.')
    writeFeedCache(user?.id, posts, { source: 'samples' })
  }, [user?.id])

  const applySampleUpdate = useCallback((mutate) => {
    setFeeds((previous) => {
      const next = mutate(previous)
      if (next === previous) return previous
      sampleDirtyRef.current = true
      return next
    })
  }, [])

  // Revalidates the live feed and merges it into what is already on screen.
  // Posts that are already known are updated in place (new comments, reactions,
  // edits); brand-new posts are either merged straight in or, when `holdNew` is
  // set, held behind the "New posts available" control so a live insert never
  // moves the reader's scroll position.
  const loadFeed = useCallback(async ({ preserveLoading = false, holdNew = false } = {}) => {
    if (!preserveLoading && !feedsRef.current.length) setLoading(true)
    setLoadError('')
    if (!feedAvailable) {
      showSamples('The live database is not configured.')
      setLoading(false)
      return
    }
    try {
      const next = await listFeed()
      if (!next.length) {
        showSamples('The live database returned no posts.')
        return
      }
      setUsingSamples(false)
      setLoadError('')
      const known = new Set(feedsRef.current.map((post) => String(post.id)))
      const fresh = next.filter((post) => !known.has(String(post.id)))
      const existing = next.filter((post) => known.has(String(post.id)))
      if (holdNew && fresh.length) setPendingFeeds((queue) => mergeFeedPosts(queue, fresh))
      const merged = mergeFeedPosts(feedsRef.current, holdNew && fresh.length ? existing : next)
      setFeeds(merged)
      feedsRef.current = merged
      writeFeedCache(user?.id, merged, { source: 'live' })
    } catch (loadError) {
      showSamples(loadError?.message || 'The live feed could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [feedAvailable, showSamples, user?.id])

  useEffect(() => { loadFeed() }, [loadFeed])

  // Reveals the posts that arrived while the reader was looking elsewhere.
  const showPendingPosts = useCallback(() => {
    if (!pendingFeeds.length) return
    const merged = mergeFeedPosts(feedsRef.current, pendingFeeds)
    feedsRef.current = merged
    setFeeds(merged)
    setPendingFeeds([])
    setPageIndex(0)
    listRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }, [pendingFeeds])

  // The manual Refresh: a full re-fetch of the latest posts. It runs the same
  // load path as a page reload but keeps the current view mounted, so the feed
  // updates in place instead of flashing the loading screen.
  const refreshFeed = useCallback(async () => {
    setRefreshing(true)
    try {
      await loadFeed({ preserveLoading: true })
    } finally {
      setRefreshing(false)
    }
  }, [loadFeed])

  useEffect(() => {
    if (!feedAvailable) return undefined
    const handleError = (e) => {
      if (e.detail?.key === 'feed') setError(e.detail.message)
    }
    window.addEventListener('nexus:sync-error', handleError)
    const unsubscribe = subscribeFeed(() => { loadFeed({ preserveLoading: true, holdNew: true }) })
    return () => {
      window.removeEventListener('nexus:sync-error', handleError)
      unsubscribe()
    }
  }, [feedAvailable, loadFeed])

  // Keeps today's generated batch present. The check is idempotent, so running
  // it now and on every tick after a day rollover never duplicates a day's
  // 4–5 posts.
  useEffect(() => {
    if (!usingSamples) return undefined
    const apply = () => setFeeds((previous) => {
      const next = ensureDailyBatch(previous, { now: Date.now() })
      if (next !== previous) feedsRef.current = next
      return next
    })
    apply()
    const timer = window.setInterval(apply, SAMPLE_DAY_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [usingSamples])

  useEffect(() => {
    feedsRef.current = feeds
    if (!usingSamples || !sampleDirtyRef.current) return undefined
    window.clearTimeout(sampleWriteTimerRef.current)
    sampleWriteTimerRef.current = window.setTimeout(() => {
      sampleDirtyRef.current = false
      writeSampleHistory(feeds)
    }, SAMPLE_WRITE_DEBOUNCE_MS)
    return () => window.clearTimeout(sampleWriteTimerRef.current)
  }, [feeds, usingSamples])


  useEffect(() => {
    const loadContacts = async () => {
      try { setContacts(await getContacts()) } catch { setContacts([]) }
    }
    loadContacts()
    const handleUpdate = () => loadContacts()
    window.addEventListener('nexus-contacts:updated', handleUpdate)
    return () => window.removeEventListener('nexus-contacts:updated', handleUpdate)
  }, [])

  useEffect(() => {
    setSharedStatus({})
    setCopiedStatus(false)
    setShareError('')
    setShareNotice('')
  }, [activeShareFeedId])

  // Posts visible under the current timeframe filter. Sorted newest-first by
  // creation date, then filtered, so the ordering is guaranteed regardless of
  // the source. Recomputed when posts, the timeframe, or the shared clock
  // change. Page 0 therefore always holds the newest posts.
  const visibleFeeds = useMemo(
    () => filterFeedsByTimeframe(sortFeedsByDateDesc(feeds), timeframe, now),
    [feeds, timeframe, now],
  )

  // The current page of posts. FEED_PAGE_SIZE is a fixed constant in the 7–10
  // range, so the same number of posts shows on every screen and device. The
  // clamped index means a page can never point past the end of the list.
  const { pageItems, pageIndex: currentPage, pageCount } = useMemo(
    () => paginateFeeds(visibleFeeds, pageIndex, FEED_PAGE_SIZE),
    [visibleFeeds, pageIndex],
  )

  // Where the current page sits in the series. Drives the Back/Next controls:
  // Back is painted green on the first page and Next red on the last page, and
  // the same flags gate the buttons so navigation stays in range.
  const pagePosition = useMemo(
    () => feedPagePosition(currentPage, pageCount),
    [currentPage, pageCount],
  )

  // Return to the first page when the filter changes, and keep the page in range
  // as the visible list grows or shrinks, so navigation can never reference a
  // page that no longer exists.
  useEffect(() => { setPageIndex(0) }, [timeframe])
  // Remember the selection so it survives navigating away from the feed.
  useEffect(() => { storeFeedTimeframe(timeframe) }, [timeframe])
  useEffect(() => {
    setPageIndex((prev) => clampPageIndex(prev, pageCount))
  }, [pageCount])

  // Page-level navigation: Back/Next move a whole page of posts at a time and
  // return the reader to the top of the new page. The index is clamped and the
  // empty case guarded so an invalid navigation state can never be reached.
  const goToPage = useCallback((delta) => {
    setPageIndex((prev) => clampPageIndex(prev + delta, pageCount))
    listRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }, [pageCount])

  // ---- Composer -----------------------------------------------------------
  const resetComposer = () => {
    setComposerOpen(false)
    setComposerId(null)
    setComposerText('')
    setComposerMedia([])
    setComposerProgress(null)
  }

  const startEdit = (feed) => {
    setComposerId(feed.id)
    setComposerText(feed.content || '')
    setComposerMedia(Array.isArray(feed.media) ? feed.media : [])
    setComposerOpen(true)
    setMenuFeedId(null)
  }

  const addMediaFiles = async (files) => {
    if (!files.length) return
    setComposerBusy(true)
    setError('')
    setNotice('')
    const unscanned = []
    try {
      for (const [index, file] of files.entries()) {
        if (composerMedia.length + index >= MAX_MEDIA) throw new Error(`You can attach up to ${MAX_MEDIA} items.`)
        const uploaded = await uploadFeedMedia({
          userId: user?.id,
          file,
          onProgress: (percent) => setComposerProgress({ percent, label: `Uploading ${file.name}` }),
        })
        if (uploaded.scanStatus && uploaded.scanStatus !== 'clean') unscanned.push(file.name)
        setComposerMedia((prev) => [...prev, {
          url: uploaded.fileUrl,
          type: uploaded.fileType === 'video' ? 'video' : 'image',
          name: uploaded.fileName,
        }])
      }
      if (unscanned.length) setNotice(`Virus scanning was unavailable for: ${unscanned.join(', ')}.`)
    } catch (uploadError) {
      setError(uploadError?.message || 'The file could not be uploaded.')
    } finally {
      setComposerBusy(false)
      setComposerProgress(null)
    }
  }

  const addMedia = async (event) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    await addMediaFiles(files)
  }

  const publish = async () => {
    if (composerBusy) return
    setError('')
    setNotice('')
    setComposerBusy(true)
    if (usingSamples) {
      if (composerId) {
        applySampleUpdate((posts) => posts.map((post) => post.id === composerId
          ? { ...post, content: composerText, media: composerMedia, edited: true, updatedAt: new Date().toISOString() }
          : post))
        setNotice('Preview post updated.')
      } else {
        const post = createSamplePost({ now: Date.now(), seed: sampleSeed })
        post.userId = String(user?.id || 'sample-you')
        post.userName = user?.fullName || user?.name || 'You'
        post.userAvatar = user?.avatarUrl || null
        post.countryCode = user?.country || null
        post.countryName = countryName(user?.country) || null
        post.flagEmoji = countryFlag(user?.country) || null
        post.content = composerText
        post.media = composerMedia
        post.isAdminPost = isAdmin
        applySampleUpdate((posts) => [post, ...posts])
        setNotice('Preview post published.')
      }
      resetComposer()
      setComposerBusy(false)
      return
    }
    try {
      if (composerId) {
        await updateFeedPost({ id: composerId, content: composerText, media: composerMedia })
        setNotice('Post updated.')
      } else {
        await createFeedPost({ content: composerText, media: composerMedia, isAdmin })
        setNotice('Post published.')
      }
      resetComposer()
      await loadFeed()
    } catch (publishError) {
      setError(publishError?.message || 'Your post could not be saved.')
    } finally {
      setComposerBusy(false)
    }
  }

  const removePost = async (feedId) => {
    if (!window.confirm('Delete this post permanently?')) return
    setMenuFeedId(null)
    if (usingSamples) {
      applySampleUpdate((posts) => deleteSamplePost(posts, { postId: feedId }))
      setNotice('Preview post deleted.')
      return
    }
    try {
      await deleteFeedPost(feedId)
      setFeeds((prev) => prev.filter((feed) => feed.id !== feedId))
      setNotice('Post deleted.')
    } catch (deleteError) {
      setError(deleteError?.message || 'The post could not be deleted.')
    }
  }

  const moderatePost = async (feedId, status) => {
    setMenuFeedId(null)
    if (usingSamples) {
      applySampleUpdate((posts) => setSamplePostStatus(posts, { postId: feedId, status }))
      setNotice(status === 'active' ? 'Preview post restored.' : 'Preview post status updated.')
      return
    }
    try {
      await setFeedPostStatus({ id: feedId, status })
      setNotice(status === 'active' ? 'Post restored.' : 'Post hidden from the public feed.')
      await loadFeed()
    } catch (moderateError) {
      setError(moderateError?.message || 'The post could not be moderated.')
    }
  }

  // ---- Report & block (store UGC policy) ----------------------------------
  const blockFromFeed = async (feed) => {
    setMenuFeedId(null)
    if (!window.confirm(`Block ${feed.userName}? You will no longer see their posts or comments.`)) return
    setError('')
    try {
      await blockUser(feed.userId)
      setNotice(`${feed.userName} is now blocked. You can unblock them in Settings → Account.`)
      await loadFeed()
    } catch (blockError) {
      setError(blockError?.message || 'That member could not be blocked.')
    }
  }

  // ---- Reactions ----------------------------------------------------------
  // Tapping the emoji the viewer already chose clears it, matching the chat
  // message reaction toggle; any other emoji switches their reaction.
  const reactToPost = async (feedId, emoji) => {
    if (!user?.id) return
    setReactionPickerId(null)
    setPickerTarget(null)
    const mine = feeds.find((feed) => feed.id === feedId)?.reactedBy?.[String(user.id)]
    const next = mine === emoji ? '' : emoji
    if (usingSamples) {
      applySampleUpdate((posts) => setSampleReaction(posts, { postId: feedId, userId: user.id, emoji: next }))
      return
    }
    try {
      await setFeedReaction({ postId: feedId, userId: user.id, emoji: next })
      await loadFeed()
    } catch (reactionError) {
      setError(reactionError?.message || 'Your reaction could not be saved.')
    }
  }

  const reactToComment = async (commentId, emoji) => {
    if (!user?.id) return
    setCommentReactionPickerId(null)
    setPickerTarget(null)
    const mine = findComment(feeds, commentId)?.reactedBy?.[String(user.id)]
    const next = mine === emoji ? '' : emoji
    if (usingSamples) {
      applySampleUpdate((posts) => setSampleCommentReaction(posts, { postId: activeCommentFeedId, commentId, userId: user.id, emoji: next }))
      return
    }
    try {
      await setFeedCommentReaction({ commentId, userId: user.id, emoji: next })
      await loadFeed()
    } catch (reactionError) {
      setError(reactionError?.message || 'Your reaction could not be saved.')
    }
  }

  // ---- Comments -----------------------------------------------------------
  const addComment = async (feedId, parentId = null) => {
    const text = parentId ? (replyInputs[parentId] || '') : commentInput
    if (!text.trim()) return
    if (usingSamples) {
      applySampleUpdate((posts) => addSampleComment(posts, {
        postId: feedId,
        parentId,
        content: text,
        author: { id: user?.id, name: user?.fullName || user?.name || 'You', avatarUrl: user?.avatarUrl || null, flagEmoji: countryFlag(user?.country) || null },
        now: Date.now(),
      }))
      if (parentId) { setReplyInputs((previous) => ({ ...previous, [parentId]: '' })); setActiveReplyId(null) }
      else setCommentInput('')
      setNotice('Preview comment added.')
      return
    }
    try {
      await createFeedComment({ postId: feedId, content: text, parentId })
      if (parentId) { setReplyInputs((prev) => ({ ...prev, [parentId]: '' })); setActiveReplyId(null) }
      else setCommentInput('')
      await loadFeed()
    } catch (commentError) {
      setError(commentError?.message || 'Your comment could not be added.')
    }
  }

  const saveCommentEdit = async (commentId) => {
    if (!editingComment.text.trim()) return
    if (usingSamples) {
      applySampleUpdate((posts) => updateSampleComment(posts, { postId: activeCommentFeedId, commentId, content: editingComment.text, now: Date.now() }))
      setEditingComment({ id: null, text: '' })
      setNotice('Preview comment updated.')
      return
    }
    try {
      await updateFeedComment({ id: commentId, content: editingComment.text })
      setEditingComment({ id: null, text: '' })
      await loadFeed()
    } catch (commentError) {
      setError(commentError?.message || 'The comment could not be updated.')
    }
  }

  const removeComment = async (commentId) => {
    if (!window.confirm('Delete this comment?')) return
    if (usingSamples) {
      applySampleUpdate((posts) => deleteSampleComment(posts, { postId: activeCommentFeedId, commentId }))
      setNotice('Preview comment deleted.')
      return
    }
    try {
      await deleteFeedComment(commentId)
      await loadFeed()
    } catch (commentError) {
      setError(commentError?.message || 'The comment could not be deleted.')
    }
  }

  const moderateComment = async (commentId, status) => {
    if (usingSamples) {
      applySampleUpdate((posts) => setSampleCommentStatus(posts, { postId: activeCommentFeedId, commentId, status }))
      setNotice('Preview comment status updated.')
      return
    }
    try {
      await setFeedCommentStatus({ id: commentId, status })
      await loadFeed()
    } catch (commentError) {
      setError(commentError?.message || 'The comment could not be moderated.')
    }
  }

  // ---- Share --------------------------------------------------------------
  // Every post has a stable deep link; the same link is used for the copy action,
  // the native share sheet and each third-party platform.
  const buildShareUrl = (feedId) => `${window.location.origin}/app/feeds#post-${feedId}`
  const shareTextFor = (feed) => `Nexus Chat — ${feed.userName}: "${String(feed.content || '').slice(0, 200)}"`
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const handleCopyLink = () => {
    const link = buildShareUrl(activeShareFeedId)
    navigator.clipboard?.writeText(link)
    setCopiedStatus(true)
    setShareNotice('Link copied to the clipboard.')
    setTimeout(() => setCopiedStatus(false), 2000)
  }

  const handleNativeShare = async () => {
    if (!activeShareFeed) return
    setShareError('')
    setShareNotice('')
    try {
      await navigator.share({
        title: 'Nexus Chat',
        text: shareTextFor(activeShareFeed),
        url: buildShareUrl(activeShareFeed.id),
      })
      setShareNotice('Shared successfully.')
    } catch (nativeError) {
      // A dismissed share sheet is not an error worth surfacing.
      if (nativeError?.name !== 'AbortError') setShareError(nativeError?.message || 'Sharing was not completed.')
    }
  }

  const handleShareToPlatform = (platform) => {
    if (!activeShareFeed) return
    setShareError('')
    const url = buildShareUrl(activeShareFeed.id)
    const text = shareTextFor(activeShareFeed)
    window.open(platform.build(url, text), '_blank', 'noopener,noreferrer')
    setShareNotice(`Opening ${platform.label} to share this post.`)
  }

  const handleSendToContact = async (contact) => {
    const feed = feeds.find((item) => item.id === activeShareFeedId)
    if (!feed) return
    setShareError('')
    try {
      const recipient = await searchUserByNexusId(contact.nexusId)
      if (!recipient || !user?.id) throw new Error('Could not resolve this contact to a registered Nexus account.')
      const chats = await getChats(user.id)
      const participants = [String(user.id), String(recipient.id)].sort()
      let chat = chats.find((item) => {
        const ids = (item.participant_ids || []).map(String).sort()
        return ids.length === participants.length && ids.every((id, index) => id === participants[index])
      })
      if (!chat) {
        chat = await createChat({
          title: recipient.fullName || contact.name,
          type: 'private',
          avatar_url: recipient.avatarUrl || null,
          owner_id: user.id,
          participantIds: participants,
        })
      }
      const content = `📢 Shared post by ${feed.userName}:\n\n"${feed.content}"`
      await sendChatMessage(chat.id, {
        content,
        type: 'text',
        sender_id: String(user.id),
        encrypted: false,
      })
      setSharedStatus((prev) => ({ ...prev, [contact.id]: true }))
      setShareNotice(`Sent to ${contact.name}.`)
    } catch (shareSendError) {
      setShareError(shareSendError?.message || 'The post could not be delivered.')
    }
  }

  const activeCommentFeed = feeds.find((feed) => feed.id === activeCommentFeedId)
  const activeShareFeed = feeds.find((feed) => feed.id === activeShareFeedId)

  const renderComment = (comment, feedId, depth = 0) => (
    <div key={comment.id} data-testid="feed-comment" className={`flex items-start gap-3 ${depth ? 'mt-3 border-l border-border/70 pl-3' : 'border-b border-border/40 pb-4 last:border-0 last:pb-0'}`}>
      <Avatar src={comment.userAvatar} alt={comment.userName} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="rounded-2xl bg-muted/70 px-4 py-2.5">
          {comment.flagEmoji && <span aria-hidden="true" className="mr-1">{comment.flagEmoji}</span>}
          <span className="mr-1.5 text-sm font-bold text-foreground">{comment.userName}</span>
          {editingComment.id === comment.id ? (
            <span className="mt-1 flex gap-2">
              <input
                value={editingComment.text}
                onChange={(e) => setEditingComment({ id: comment.id, text: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') saveCommentEdit(comment.id) }}
                data-testid="comment-edit-input"
                maxLength={FEED_COMMENT_MAX_LENGTH}
                className="flex-1 rounded-lg border border-border bg-background px-2 py-1 text-sm"
              />
              <button onClick={() => saveCommentEdit(comment.id)} className="text-xs font-semibold text-primary">Save</button>
              <button onClick={() => setEditingComment({ id: null, text: '' })} className="text-xs text-muted-foreground">Cancel</button>
            </span>
          ) : (
            <span className="break-words text-sm text-foreground">{comment.content}</span>
          )}
          {comment.edited && editingComment.id !== comment.id && <span className="ml-1 text-[10px] text-muted-foreground">(edited)</span>}
          {comment.status !== 'active' && <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] text-destructive">{comment.status}</span>}
        </div>

        <div data-testid="comment-actions" className="ml-2 mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <FeedTimestamp createdAt={comment.createdAt} now={now} className="text-[10px] text-muted-foreground" />

          {comment.reactions && Object.values(comment.reactions).some((count) => count > 0) && (
            <span className="flex items-center gap-1">
              {Object.entries(comment.reactions).filter(([, count]) => count > 0).map(([emoji, count]) => (
                <span key={emoji} className="rounded-full border border-border px-1.5 py-0.5">{emoji} {count}</span>
              ))}
              {comment.reactedBy?.[String(user?.id)] && <span className="text-primary">You: {comment.reactedBy[String(user?.id)]}</span>}
            </span>
          )}

          <span className="relative">
            <button
              onClick={() => setCommentReactionPickerId(commentReactionPickerId === comment.id ? null : comment.id)}
              className={`font-semibold hover:underline ${comment.reactedBy?.[String(user?.id)] ? 'text-primary' : ''}`}
            >
              React
            </button>
            {commentReactionPickerId === comment.id && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setCommentReactionPickerId(null)} />
                <div className="absolute bottom-full left-0 z-20 mb-1.5 flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-1.5 shadow-lg">
                  {FEED_REACTION_EMOJIS.map((emoji) => (
                    <button key={emoji} onClick={() => reactToComment(comment.id, emoji)} className={`${EMOJI_PICKER_CONFIG.quickReactionTextClass} transition hover:scale-125`}>{emoji}</button>
                  ))}
                  <button
                    onClick={() => { setPickerTarget({ kind: 'comment', id: comment.id, feedId }); setCommentReactionPickerId(null) }}
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-sm font-bold text-muted-foreground"
                    title="More reactions"
                  >+</button>
                </div>
              </>
            )}
          </span>

          <button onClick={() => setActiveReplyId(activeReplyId === comment.id ? null : comment.id)} className="font-semibold hover:underline">
            {comment.replies?.length ? `Reply (${comment.replies.length})` : 'Reply'}
          </button>

          {(String(comment.userId) === String(user?.id)) && (
            <>
              <button onClick={() => setEditingComment({ id: comment.id, text: comment.content })} className="hover:underline">Edit</button>
              <button onClick={() => removeComment(comment.id)} className="text-destructive hover:underline">Delete</button>
            </>
          )}
          {String(comment.userId) !== String(user?.id) && (
            <button
              onClick={() => setReportTarget({ type: 'comment', id: comment.id, label: `this comment by ${comment.userName}` })}
              className="hover:underline"
            >
              Report
            </button>
          )}
          {isAdmin && comment.status === 'active' && (
            <>
              <button onClick={() => moderateComment(comment.id, 'hidden')} className="hover:underline">Hide</button>
              <button onClick={() => moderateComment(comment.id, 'removed')} className="text-destructive hover:underline">Remove</button>
            </>
          )}
          {isAdmin && comment.status !== 'active' && (
            <button onClick={() => moderateComment(comment.id, 'active')} className="hover:underline">Restore</button>
          )}
        </div>

        {activeReplyId === comment.id && (
          <div className="ml-2 mt-2 flex gap-2">
            <input
              value={replyInputs[comment.id] || ''}
              onChange={(e) => setReplyInputs((prev) => ({ ...prev, [comment.id]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') addComment(feedId, comment.id) }}
              placeholder={`Reply to ${comment.userName}...`}
              maxLength={FEED_COMMENT_MAX_LENGTH}
              className="flex-1 rounded-full border border-border bg-muted/60 px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button onClick={() => addComment(feedId, comment.id)} className="rounded-full bg-primary p-1.5 text-primary-foreground">
              <PaperAirplaneIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {comment.replies?.map((reply) => renderComment(reply, feedId, depth + 1))}
      </div>
    </div>
  )

  return (
    <div className="flex h-full flex-1 flex-col bg-background text-foreground">
      <div className="sticky top-0 z-10 border-b border-border bg-card shadow-sm">
        <div className="flex items-center gap-4 p-4">
          <button onClick={() => navigate('/app')} className="rounded-full p-2 transition hover:bg-muted">
            <ArrowLeftIcon className="h-5 w-5" />
          </button>
          <h1 className="text-xl font-bold">Feed</h1>
          <div className="ml-auto flex items-center gap-2">
            {isAdmin && (
              <span className="hidden rounded-full bg-badge-blue/15 px-2 py-1 text-xs font-medium text-badge-blue sm:inline">Official posting</span>
            )}
            <button
              onClick={refreshFeed}
              disabled={refreshing}
              aria-label="Refresh feed"
              title="Refresh feed"
              className="flex items-center gap-1.5 rounded-full border border-border px-3 py-2 text-sm font-medium text-foreground transition hover:bg-muted disabled:opacity-50"
            >
              <ArrowPathIcon className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
            <button
              onClick={() => { resetComposer(); setComposerOpen(true) }}
              className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Create post
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Single-select timeframe filter. Short labels keep the row on one
                line on desktop and wrap cleanly on a narrow phone; the active
                window is spelled out in full by the chip beside it. */}
            <SegmentedControl
              label="Filter posts by timeframe"
              value={timeframe}
              onChange={setTimeframe}
              options={FEED_TIMEFRAME_SHORTCUTS}
            />
            {/* Persistent, always-visible chip naming the window currently
                applied, so the active filter is clear at a glance and remains
                shown after navigating away and back. */}
            <span
              data-testid="active-timeframe"
              aria-live="polite"
              className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
            >
              Active: {resolveTimeframe(timeframe).label}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => goToPage(-1)}
              disabled={!pagePosition.canGoBack}
              aria-label="Previous page of posts"
              title="Previous page of posts"
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition ${pagePosition.atFirstPage
                ? 'border-green-500 bg-green-500/15 text-green-600 disabled:opacity-100'
                : 'border-border hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent'}`}
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" /> Back
            </button>
            <button
              onClick={() => goToPage(1)}
              disabled={!pagePosition.canGoNext}
              aria-label="Next page of posts"
              title="Next page of posts"
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition ${pagePosition.atLastPage
                ? 'border-red-500 bg-red-500/15 text-red-600 disabled:opacity-100'
                : 'border-border hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent'}`}
            >
              Next <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div ref={listRef} className="mx-auto w-full max-w-2xl flex-1 space-y-4 overflow-y-auto p-4">
        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-primary">{notice}</p>}
        {usingSamples && (
          <div className="relative overflow-hidden rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-400/10 via-primary/10 to-fuchsia-400/10 px-4 py-3" role="status">
            <div className="absolute inset-y-0 left-0 w-1 animate-pulse bg-amber-400" aria-hidden="true" />
            <p className="font-semibold text-foreground">Community preview</p>
            <p className="text-xs text-muted-foreground">Live activity is unavailable right now, so this preview stays on this device.</p>
          </div>
        )}
        {pendingFeeds.length > 0 && (
          <button
            type="button"
            onClick={showPendingPosts}
            data-testid="new-posts-available"
            aria-live="polite"
            className="mx-auto flex w-full items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary shadow-sm transition hover:bg-primary/20"
          >
            <ArrowPathIcon className="h-4 w-4" />
            New posts available{pendingFeeds.length > 1 ? ` (${pendingFeeds.length})` : ''}
          </button>
        )}
        {loading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">Loading feed…</p>
        ) : loadError ? (
          <div className="flex flex-col items-center py-16 text-center">
            <ChatBubbleOvalLeftEllipsisIcon className="mb-2 h-12 w-12 text-destructive/60" />
            <p className="font-medium text-foreground">Could not load the live feed</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground" role="alert">{loadError}</p>
            <button
              type="button"
              onClick={() => loadFeed()}
              className="mt-4 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Retry
            </button>
          </div>
        ) : feeds.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-center">
            <ChatBubbleOvalLeftEllipsisIcon className="mb-2 h-12 w-12 text-muted-foreground/40" />
            <p className="font-medium text-foreground">No posts yet</p>
            <p className="text-sm text-muted-foreground">Be the first to share something.</p>
          </div>
        ) : visibleFeeds.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-center">
            <ChatBubbleOvalLeftEllipsisIcon className="mb-2 h-12 w-12 text-muted-foreground/40" />
            <p className="font-medium text-foreground">No posts in this timeframe</p>
            <p className="text-sm text-muted-foreground">Try a wider timeframe to see more posts.</p>
            <button
              onClick={() => setTimeframe(DEFAULT_FEED_TIMEFRAME)}
              className="mt-3 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Show all posts
            </button>
          </div>
        ) : (
          pageItems.map((feed) => {
            const isOwner = String(feed.userId) === String(user?.id)
            const myReaction = feed.reactedBy?.[String(user?.id)]
            const hidden = feed.status !== 'active'
            return (
              <article key={feed.id} id={`post-${feed.id}`} data-testid="feed-post" className={`nx-card overflow-hidden rounded-2xl border bg-card shadow-sm transition-shadow hover:shadow-md ${hidden ? 'border-dashed border-border opacity-80' : 'border-border'}`}>
                <div className="flex items-start gap-3 p-4 sm:p-5">
                  <Avatar src={feed.userAvatar} alt={feed.userName} size="md" className="shrink-0 ring-2 ring-primary/10" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate text-[15px] font-semibold text-foreground">{feed.userName}</span>
                      {feed.isAdminPost && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">Official</span>
                      )}
                      {hidden && (
                        <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">{feed.status}</span>
                      )}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                      {feed.authorHandle && <span className="font-medium text-foreground/70">@{feed.authorHandle}</span>}
                      {(feed.flagEmoji || feed.countryName) && <span aria-hidden="true">·</span>}
                      {feed.flagEmoji && <span aria-hidden="true">{feed.flagEmoji}</span>}
                      {feed.countryName && <span>{feed.countryName}</span>}
                      {feed.language && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span title={`Written in ${feed.language}`}>{feed.language}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <FeedTimestamp createdAt={feed.createdAt} now={now} edited={feed.edited} />
                    </p>
                  </div>
                  <div className="relative -mr-1 -mt-1 shrink-0">
                    <button onClick={() => setMenuFeedId(menuFeedId === feed.id ? null : feed.id)} className="rounded-full p-2 hover:bg-muted" title="Post options">
                      <EllipsisHorizontalIcon className="h-5 w-5 text-muted-foreground" />
                    </button>
                    {menuFeedId === feed.id && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setMenuFeedId(null)} />
                        <div className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-border bg-card py-1 text-sm shadow-lg">
                          {isOwner && <button onClick={() => startEdit(feed)} className="flex w-full items-center gap-2 px-3 py-2 hover:bg-muted"><PencilSquareIcon className="h-4 w-4" /> Edit post</button>}
                          {isOwner && <button onClick={() => removePost(feed.id)} className="flex w-full items-center gap-2 px-3 py-2 text-destructive hover:bg-muted"><TrashIcon className="h-4 w-4" /> Delete post</button>}
                          {isAdmin && feed.status === 'active' && <button onClick={() => moderatePost(feed.id, 'hidden')} className="w-full px-3 py-2 text-left hover:bg-muted">Hide from feed</button>}
                          {isAdmin && feed.status === 'active' && <button onClick={() => moderatePost(feed.id, 'removed')} className="w-full px-3 py-2 text-left text-destructive hover:bg-muted">Remove post</button>}
                          {isAdmin && feed.status !== 'active' && <button onClick={() => moderatePost(feed.id, 'active')} className="w-full px-3 py-2 text-left hover:bg-muted">Restore post</button>}
                          {!isOwner && (
                            <button onClick={() => { setMenuFeedId(null); setReportTarget({ type: 'post', id: feed.id, label: `this post by ${feed.userName}` }) }} className="flex w-full items-center gap-2 px-3 py-2 hover:bg-muted">
                              <FlagIcon className="h-4 w-4" /> Report post
                            </button>
                          )}
                          {!isOwner && (
                            <button onClick={() => blockFromFeed(feed)} className="flex w-full items-center gap-2 px-3 py-2 text-destructive hover:bg-muted">
                              <NoSymbolIcon className="h-4 w-4" /> Block {feed.userName}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {feed.content && <p className="whitespace-pre-wrap px-4 pb-3 text-[15px] leading-relaxed text-foreground sm:px-5">{feed.content}</p>}
                <MediaGrid media={feed.media} />

                <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-1 sm:px-5">
                  <ReactionSummary reactions={feed.reactions} reactedBy={feed.reactedBy} userId={user?.id} />
                  <button onClick={() => setActiveCommentFeedId(feed.id)} className="text-xs font-medium text-muted-foreground transition hover:text-foreground hover:underline">
                    {feed.comments.length} {feed.comments.length === 1 ? 'comment' : 'comments'}
                  </button>
                </div>

                <div className="relative mx-2 mb-2 flex items-center justify-between gap-1 border-t border-border pt-1 sm:mx-3">
                  <button
                    onClick={() => setReactionPickerId(reactionPickerId === feed.id ? null : feed.id)}
                    data-testid="post-react"
                    className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm transition hover:bg-muted ${myReaction ? 'text-primary' : 'text-muted-foreground'}`}
                  >
                    <HeartIcon className={`h-[18px] w-[18px] ${myReaction ? 'fill-current' : ''}`} />
                    <span className="font-medium">{myReaction ? myReaction : 'React'}</span>
                  </button>
                  <button onClick={() => setActiveCommentFeedId(feed.id)} data-testid="post-comment" className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm text-muted-foreground transition hover:bg-muted">
                    <ChatBubbleOvalLeftEllipsisIcon className="h-[18px] w-[18px]" />
                    <span className="font-medium">Comment</span>
                  </button>
                  <button onClick={() => setActiveShareFeedId(feed.id)} data-testid="post-share" className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm text-muted-foreground transition hover:bg-muted">
                    <ShareIcon className="h-[18px] w-[18px]" />
                    <span className="font-medium">Share</span>
                  </button>

                  {reactionPickerId === feed.id && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setReactionPickerId(null)} />
                      <div className="absolute bottom-full left-2 z-20 mb-1 flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-1.5 shadow-lg">
                        {FEED_REACTION_EMOJIS.map((emoji) => (
                          <button key={emoji} onClick={() => reactToPost(feed.id, emoji)} className={`${EMOJI_PICKER_CONFIG.quickReactionTextClass} transition hover:scale-125`}>{emoji}</button>
                        ))}
                        <button
                          onClick={() => { setPickerTarget({ kind: 'post', id: feed.id }); setReactionPickerId(null) }}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-sm font-bold text-muted-foreground"
                          title="More reactions"
                        >+</button>
                      </div>
                    </>
                  )}
                </div>
              </article>
            )
          })
        )}
      </div>

      {/* Composer */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="absolute inset-0" onClick={() => { if (!composerBusy) resetComposer() }} />
          <div className="relative z-10 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border p-4">
              <h3 className="font-bold text-foreground">{composerId ? 'Edit post' : 'Create post'}</h3>
              <button onClick={() => { if (!composerBusy) resetComposer() }} className="rounded-full p-1.5 hover:bg-muted">
                <XMarkIcon className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <textarea
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                rows={4}
                maxLength={FEED_POST_MAX_LENGTH}
                placeholder="What's on your mind?"
                className="w-full resize-none rounded-xl border border-border bg-muted px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {composerMedia.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {composerMedia.map((item, index) => (
                    <div key={`${item.url}-${index}`} className="relative overflow-hidden rounded-lg border border-border">
                      <ComposerMedia item={item} />
                      <button
                        onClick={() => setComposerMedia((prev) => prev.filter((_, i) => i !== index))}
                        className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white"
                        title="Remove media"
                      >
                        <XMarkIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {composerProgress && (
                <div>
                  <p className="mb-1 truncate text-xs text-muted-foreground">{composerProgress.label} · {composerProgress.percent}%</p>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary" style={{ width: `${composerProgress.percent}%` }} />
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border p-4">
              <div className="flex items-center gap-2">
                <button onClick={() => fileInputRef.current?.click()} disabled={composerBusy} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">
                  <PhotoIcon className="h-4 w-4" /> Photo
                </button>
                <button onClick={() => fileInputRef.current?.click()} disabled={composerBusy} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">
                  <VideoCameraIcon className="h-4 w-4" /> Video
                </button>
                <button type="button" onClick={() => setCameraOpen(true)} disabled={composerBusy} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">
                  <PhotoIcon className="h-4 w-4" /> Use camera
                </button>
                <input ref={fileInputRef} type="file" multiple accept={MEDIA_ACCEPT} className="hidden" onChange={addMedia} />
              </div>
              <button
                onClick={publish}
                disabled={composerBusy || (!composerText.trim() && composerMedia.length === 0)}
                className="rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {composerBusy ? 'Saving…' : composerId ? 'Save changes' : 'Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cameraOpen && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-[80] bg-black/70 p-6 text-center text-white">Loading camera…</div>}>
          <CameraCapture
            allowVideo
            onCapture={(file) => addMediaFiles([file])}
            onClose={() => setCameraOpen(false)}
          />
        </Suspense>
      )}

      {/* Comments modal */}
      {activeCommentFeed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="absolute inset-0" onClick={() => setActiveCommentFeedId(null)} />
          <div data-testid="comments-modal" className="relative z-10 flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border p-4">
              <div>
                <h3 className="text-lg font-bold text-foreground">Comments</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">On {activeCommentFeed.userName}&apos;s post</p>
              </div>
              <button onClick={() => setActiveCommentFeedId(null)} data-testid="comments-close" className="rounded-full p-1.5 hover:bg-muted">
                <XMarkIcon className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {activeCommentFeed.comments.length === 0 ? (
                <div className="flex flex-col items-center py-12 text-center">
                  <ChatBubbleOvalLeftEllipsisIcon className="mb-2 h-12 w-12 text-muted-foreground/40" />
                  <p className="text-sm font-medium text-foreground">No comments yet</p>
                  <p className="text-xs text-muted-foreground">Be the first to share your thoughts.</p>
                </div>
              ) : (
                activeCommentFeed.comments.map((comment) => renderComment(comment, activeCommentFeed.id))
              )}
            </div>

            <div className="border-t border-border p-4">
              <div className="flex gap-2">
                <input
                  value={commentInput}
                  onChange={(e) => setCommentInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addComment(activeCommentFeed.id) }}
                  placeholder="Write a comment..."
                  maxLength={FEED_COMMENT_MAX_LENGTH}
                  className="flex-1 rounded-full border border-border bg-muted px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button onClick={() => addComment(activeCommentFeed.id)} className="rounded-full bg-primary p-2.5 text-primary-foreground">
                  <PaperAirplaneIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share modal */}
      {activeShareFeed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="absolute inset-0" onClick={() => setActiveShareFeedId(null)} />
          <div data-testid="share-modal" className="relative z-10 flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border p-4">
              <h3 className="text-lg font-bold text-foreground">Share post</h3>
              <button onClick={() => setActiveShareFeedId(null)} data-testid="share-close" className="rounded-full p-1.5 hover:bg-muted">
                <XMarkIcon className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              {shareError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{shareError}</p>}
              {shareNotice && <p role="status" data-testid="share-notice" className="flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-primary"><CheckIcon className="h-4 w-4" /> {shareNotice}</p>}
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-foreground">Copy link</h4>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-muted p-2.5">
                  <LinkIcon className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  <span className="flex-1 select-all truncate text-xs text-muted-foreground">{buildShareUrl(activeShareFeed.id)}</span>
                  <button onClick={handleCopyLink} className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium ${copiedStatus ? 'bg-green-500 text-white' : 'bg-primary text-primary-foreground'}`}>
                    {copiedStatus ? <><CheckIcon className="h-3.5 w-3.5" /> Copied</> : 'Copy'}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-foreground">Share to</h4>
                <div className="flex flex-wrap gap-2">
                  {canNativeShare && (
                    <button
                      onClick={handleNativeShare}
                      className="flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      <ShareIcon className="h-3.5 w-3.5" /> Share…
                    </button>
                  )}
                  {SHARE_PLATFORMS.map((platform) => (
                    <button
                      key={platform.id}
                      onClick={() => handleShareToPlatform(platform)}
                      className="rounded-full border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-muted"
                    >
                      {platform.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-foreground">Send to Nexus contacts</h4>
                {contacts.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">No contacts found</p>
                ) : (
                  <div className="max-h-60 space-y-2.5 overflow-y-auto pr-1">
                    {contacts.map((contact) => {
                      const isSent = sharedStatus[contact.id]
                      return (
                        <div key={contact.id} className="flex items-center justify-between rounded-xl border border-border bg-card p-2">
                          <div className="flex items-center gap-3">
                            <Avatar src={contact.avatarUrl} alt={contact.name} size="sm" />
                            <div>
                              <span className="block text-sm font-bold leading-none text-foreground">{contact.name}</span>
                              <span className="text-[10px] text-muted-foreground">ID: {contact.nexusId}</span>
                            </div>
                          </div>
                          <button
                            onClick={() => handleSendToContact(contact)}
                            disabled={isSent}
                            className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium ${isSent ? 'cursor-default border border-green-500/20 bg-green-500/10 text-green-500' : 'bg-secondary text-secondary-foreground'}`}
                          >
                            {isSent ? <><CheckIcon className="h-3.5 w-3.5" /> Sent</> : 'Send'}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {pickerTarget && (
        <Suspense fallback={<div role="status" aria-label="Loading emoji picker" className="fixed inset-0 z-50" />}>
          <UniversalEmojiPicker
            onSelect={(emoji) => {
              if (pickerTarget.kind === 'post') reactToPost(pickerTarget.id, emoji)
              else reactToComment(pickerTarget.id, emoji, pickerTarget.feedId)
            }}
            onClose={() => setPickerTarget(null)}
          />
        </Suspense>
      )}

      {reportTarget && (
        <ReportDialog
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          targetLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
          onSubmitted={() => setNotice('Thanks — your report has been sent to our moderators.')}
        />
      )}
    </div>
  )
}
