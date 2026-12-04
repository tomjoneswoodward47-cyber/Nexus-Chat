// Page-level pagination for the Feeds page. The page size is a fixed constant in
// the 7–10 range so every screen shows the same number of posts per page
// regardless of viewport size or device type. Kept pure (no React, no DOM) so
// the slicing and clamping behavior is unit tested directly.

// Posts shown per Feed page. Deliberately fixed — not responsive — so the count
// is identical across phone, tablet and desktop.
export const FEED_PAGE_SIZE = 8
// The allowed range for posts per page, asserted by the test suite.
export const FEED_PAGE_SIZE_MIN = 7
export const FEED_PAGE_SIZE_MAX = 10

// Orders posts newest-first by their created timestamp. The live feed already
// arrives in this order, but sorting here makes the property explicit and keeps
// the feed correct no matter the source (live rows, samples, or a mixed list).
// A stable sort is used, so posts sharing a timestamp — and posts with an
// unparseable timestamp, which sink to the end — keep their existing order.
export function sortFeedsByDateDesc(feeds) {
  const list = Array.isArray(feeds) ? [...feeds] : []
  return list.sort((a, b) => {
    const aAt = new Date(a?.createdAt).getTime()
    const bAt = new Date(b?.createdAt).getTime()
    const aValue = Number.isFinite(aAt) ? aAt : Number.NEGATIVE_INFINITY
    const bValue = Number.isFinite(bAt) ? bAt : Number.NEGATIVE_INFINITY
    return bValue - aValue
  })
}

// Clamps a page index into [0, pageCount - 1]. A list with no pages (an empty
// feed) resolves to 0 rather than a negative index.
export function clampPageIndex(index, pageCount) {
  const count = Number.isFinite(pageCount) ? Math.trunc(pageCount) : 0
  if (count <= 0) return 0
  const value = Number.isFinite(index) ? Math.trunc(index) : 0
  return Math.min(Math.max(value, 0), count - 1)
}

// Resolves where a page sits within the page series. The Feeds page uses this
// to drive the Back/Next controls: `atFirstPage` paints Back green, `atLastPage`
// paints Next red, and `canGoBack`/`canGoNext` gate the buttons so a navigation
// can never leave the valid range. An empty list has no pages, so every flag is
// false and neither button is tinted.
export function feedPagePosition(pageIndex, pageCount) {
  const count = Number.isFinite(pageCount) ? Math.max(0, Math.trunc(pageCount)) : 0
  const hasPages = count > 0
  const index = clampPageIndex(pageIndex, count)
  return {
    index,
    pageCount: count,
    atFirstPage: hasPages && index <= 0,
    atLastPage: hasPages && index >= count - 1,
    canGoBack: hasPages && index > 0,
    canGoNext: hasPages && index < count - 1,
  }
}

// Slices `feeds` down to a single page. Returns the items to render plus the
// clamped index and total page count, so the Back/Next controls can never point
// at a page that does not exist. Ordering is preserved: page 0 holds the first
// (newest) posts and later pages hold progressively older ones.
export function paginateFeeds(feeds, pageIndex = 0, pageSize = FEED_PAGE_SIZE) {
  const list = Array.isArray(feeds) ? feeds : []
  const size = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : FEED_PAGE_SIZE
  const pageCount = list.length ? Math.ceil(list.length / size) : 0
  const index = clampPageIndex(pageIndex, pageCount)
  const start = index * size
  return {
    pageItems: list.slice(start, start + size),
    pageIndex: index,
    pageCount,
    pageSize: size,
    total: list.length,
  }
}
