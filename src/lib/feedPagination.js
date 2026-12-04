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

// Clamps a page index into [0, pageCount - 1]. A list with no pages (an empty
// feed) resolves to 0 rather than a negative index.
export function clampPageIndex(index, pageCount) {
  const count = Number.isFinite(pageCount) ? Math.trunc(pageCount) : 0
  if (count <= 0) return 0
  const value = Number.isFinite(index) ? Math.trunc(index) : 0
  return Math.min(Math.max(value, 0), count - 1)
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
