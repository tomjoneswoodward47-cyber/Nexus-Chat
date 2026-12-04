import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { feedPagePosition } from '../src/lib/feedPagination.js'

// Pagination control behavior for the Feeds page. `feedPagePosition` is the pure
// source of truth for where a page sits in the series; the page turns Back green
// on the first page and Next red on the last page, and no longer shows a page
// series indicator ("1 / 34"). Both the pure logic and the shipped JSX are
// asserted here.

const page = readFileSync(new URL('../src/pages/FeedsPage.jsx', import.meta.url), 'utf8')

test('the first page flags Back as the start and allows going forward', () => {
  const position = feedPagePosition(0, 3)
  assert.equal(position.index, 0)
  assert.equal(position.atFirstPage, true)
  assert.equal(position.atLastPage, false)
  assert.equal(position.canGoBack, false)
  assert.equal(position.canGoNext, true)
})

test('a middle page allows navigation both ways and is not tinted', () => {
  const position = feedPagePosition(1, 3)
  assert.equal(position.atFirstPage, false)
  assert.equal(position.atLastPage, false)
  assert.equal(position.canGoBack, true)
  assert.equal(position.canGoNext, true)
})

test('the last page flags Next as the end and allows going back', () => {
  const position = feedPagePosition(2, 3)
  assert.equal(position.atFirstPage, false)
  assert.equal(position.atLastPage, true)
  assert.equal(position.canGoBack, true)
  assert.equal(position.canGoNext, false)
})

test('a single page is both the first and the last page', () => {
  const position = feedPagePosition(0, 1)
  assert.equal(position.atFirstPage, true)
  assert.equal(position.atLastPage, true)
  assert.equal(position.canGoBack, false)
  assert.equal(position.canGoNext, false)
})

test('an empty list has no pages and tints neither button', () => {
  const position = feedPagePosition(0, 0)
  assert.equal(position.index, 0)
  assert.equal(position.atFirstPage, false)
  assert.equal(position.atLastPage, false)
  assert.equal(position.canGoBack, false)
  assert.equal(position.canGoNext, false)
})

test('an out-of-range index clamps instead of pointing past the series', () => {
  assert.equal(feedPagePosition(99, 3).index, 2)
  assert.equal(feedPagePosition(99, 3).atLastPage, true)
  assert.equal(feedPagePosition(-5, 3).index, 0)
  assert.equal(feedPagePosition(-5, 3).atFirstPage, true)
})

test('invalid inputs degrade to an empty, untinted position', () => {
  const position = feedPagePosition(undefined, undefined)
  assert.equal(position.pageCount, 0)
  assert.equal(position.atFirstPage, false)
  assert.equal(position.atLastPage, false)
  assert.equal(position.canGoBack, false)
  assert.equal(position.canGoNext, false)
})

test('the page series indicator is removed from the controls', () => {
  assert.ok(!page.includes('${currentPage + 1} / ${pageCount}'), 'no "1 / 34" style counter')
  assert.ok(!page.includes("'0 / 0'"), 'no empty counter')
  assert.ok(!page.includes('min-w-[3.5rem]'), 'the counter span is gone')
})

test('Back is green on the first page and Next is red on the last page', () => {
  assert.ok(page.includes('border-green-500'), 'Back uses the green first-page state')
  assert.ok(page.includes('border-red-500'), 'Next uses the red last-page state')
  assert.ok(page.includes('pagePosition.atFirstPage'), 'the green state keys off the first page')
  assert.ok(page.includes('pagePosition.atLastPage'), 'the red state keys off the last page')
})

test('the Back and Next buttons are gated by the pure page position', () => {
  assert.ok(page.includes('disabled={!pagePosition.canGoBack}'), 'Back cannot leave the first page')
  assert.ok(page.includes('disabled={!pagePosition.canGoNext}'), 'Next cannot leave the last page')
})
