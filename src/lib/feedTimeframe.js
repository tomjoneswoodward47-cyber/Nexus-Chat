// Timeframe filtering for the Feeds page. The options are presented as a
// control on the page and applied to the visible post list. Kept as a pure
// module so the filter behavior (including invalid selections) is unit tested.

const MINUTE = 60000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// `ms: null` means "no cutoff" (show everything). Order is display order.
export const FEED_TIMEFRAMES = [
  { id: 'all', label: 'All time', ms: null },
  { id: 'day', label: 'Past 24 hours', ms: DAY },
  { id: 'week', label: 'Past week', ms: 7 * DAY },
  { id: 'month', label: 'Past month', ms: 30 * DAY },
  { id: 'year', label: 'Past year', ms: 365 * DAY },
]

export const DEFAULT_FEED_TIMEFRAME = 'all'

// Where the reader's chosen timeframe is remembered on the device, so the
// selection survives navigating away from the feed and reloading the app.
export const FEED_TIMEFRAME_STORAGE_KEY = 'nexus_feed_timeframe'

// True only for an id that maps to a real timeframe option, so a stale stored
// value can never be applied to the filter.
export function isValidFeedTimeframe(timeframeId) {
  return FEED_TIMEFRAMES.some((entry) => entry.id === timeframeId)
}

// Reads the persisted timeframe, falling back to the default when nothing is
// stored or the stored value is unknown (a bad value must never blank the page).
// Guarded because localStorage can be unavailable (privacy mode, SSR, tests).
export function readStoredFeedTimeframe() {
  try {
    const stored = globalThis.localStorage?.getItem(FEED_TIMEFRAME_STORAGE_KEY)
    return isValidFeedTimeframe(stored) ? stored : DEFAULT_FEED_TIMEFRAME
  } catch {
    return DEFAULT_FEED_TIMEFRAME
  }
}

// Persists the selection so it survives a later mount. Best-effort: if storage
// is unavailable the in-memory selection still works for this session.
export function storeFeedTimeframe(timeframeId) {
  if (!isValidFeedTimeframe(timeframeId)) return
  try {
    globalThis.localStorage?.setItem(FEED_TIMEFRAME_STORAGE_KEY, timeframeId)
  } catch {
    /* storage unavailable — keep the in-memory selection only */
  }
}

// Resolves a timeframe id to its definition, falling back to the default for an
// unknown id so an invalid filter selection can never blank the page.
export function resolveTimeframe(timeframeId) {
  return FEED_TIMEFRAMES.find((entry) => entry.id === timeframeId)
    ?? FEED_TIMEFRAMES.find((entry) => entry.id === DEFAULT_FEED_TIMEFRAME)
}

// Filters posts to those created within the selected timeframe. Posts with an
// unparseable timestamp are excluded from finite windows but kept in "all time".
export function filterFeedsByTimeframe(feeds, timeframeId, now = Date.now()) {
  const list = Array.isArray(feeds) ? feeds : []
  const timeframe = resolveTimeframe(timeframeId)
  if (!timeframe.ms) return list
  const cutoff = now - timeframe.ms
  return list.filter((feed) => {
    const at = new Date(feed?.createdAt).getTime()
    return Number.isFinite(at) && at >= cutoff
  })
}
