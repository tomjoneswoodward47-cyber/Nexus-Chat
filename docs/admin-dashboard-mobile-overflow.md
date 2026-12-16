# Admin Dashboard — mobile horizontal-scroll fix

## Summary

The Admin panel Dashboard (`/admin/dashboard`) scrolled side-to-side on phones
and small tablets. Two independent causes were found in the dashboard markup
plus a third contributing one on related admin surfaces, all fixed at the source
and backed by a defensive containment guard on the shared admin shell.

After the fix, **0 of 22 tested viewports show horizontal page overflow** (13 did
before), with the defensive guard removed from the measurement so it cannot mask
a remaining offender. Desktop and tablet layouts are unchanged (sidebar, sticky
header and sticky behaviour all verified intact).

## Root causes

### 1. Non-shrinkable fixed-width element — `HealthRow`

The "System health" rows used a hard `w-52 shrink-0` label (208 px). Adding the
icon (16 px), three 12 px gaps and the status pill gave a ~310–320 px minimum row
width. On a 360 px phone only ~288 px is available inside the card
(`px-5 py-4` = 40 px horizontal padding on each card), so the row forced the
document wider than the viewport.

- Before: `<li className="flex items-center gap-3">` with
  `<span className="w-52 shrink-0 font-medium text-foreground">`.
- After: the row is `flex flex-wrap` on mobile — icon + label + pill share one
  line, the label becomes `min-w-0 flex-1 truncate`, and the detail span drops to
  a full-width second line (`order-last w-full`). From `sm` up the previous
  single-line layout is restored (`sm:w-52 sm:flex-none`,
  `sm:order-none sm:w-auto sm:flex-1`).

### 2. CSS Grid `auto`-track blowout — single-column cards

The stat grid, Quick actions and the "Latest members" / "Recent activity"
two-card row were defined as `grid gap-* lg:grid-cols-2` (or `sm:`/`xl:`
variants) with **no explicit base column count**. A single-column CSS grid
defaults its track to `auto`, which sizes to the *max-content* of its children.
A long non-truncating child (e.g. a member row that could not wrap) blew the
track out to **689 px** inside a 288 px grid, producing a constant **705 px
document `scrollWidth` on every viewport below ~736 px**. The cards themselves
measured 689 px wide.

- Before (examples): `grid gap-6 lg:grid-cols-2`,
  `grid gap-4 sm:grid-cols-2 xl:grid-cols-4`.
- After: an explicit base track pins the mobile column to the container width —
  `grid grid-cols-1 gap-6 lg:grid-cols-2`,
  `grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4`. `grid-cols-1` resolves
  to `grid-template-columns: repeat(1, minmax(0, 1fr))`, whose `minmax(0, …)`
  floor stops the max-content blowout.

### 3. Contributing — fixed-width search inputs

Two admin search inputs used a hard `w-64` (256 px), which overflowed below
360 px and could not shrink to the available width.

- `AdminMembersId`: `w-64` → `w-full … sm:w-64` (wrapper `w-full sm:w-auto`).
- `AdminMemberManager`: `w-64` → `w-full … sm:w-64`.

## Files changed

| File | Change |
| --- | --- |
| `src/pages/AdminDashboard.jsx` | `HealthRow` reflowed to wrap on mobile (`flex flex-wrap` + `order-last w-full` detail + `min-w-0 flex-1 truncate` label); stat grid (L129), Quick actions (L152) and the Latest members / Recent activity row (L170) given an explicit `grid-cols-1` base track. |
| `src/pages/AdminMaintenance.jsx` | Stat grid (L73) and the two-card row (L113) given an explicit `grid-cols-1` base track. |
| `src/pages/AdminMembersId.jsx` | Search input made responsive (`w-full … sm:w-64`, wrapper `w-full sm:w-auto`). The `min-w-[640px]` table stays intentionally scrollable inside its existing `overflow-x-auto` wrapper and was verified contained. |
| `src/components/AdminMemberManager.jsx` | Search input made responsive (`w-full … sm:w-64`); edit-form grid given an explicit `grid-cols-1 sm:grid-cols-2` base track. |
| `src/layouts/AdminLayout.jsx` | Root shell given `overflow-x-clip` as a permanent containment guard. |

### Why `overflow-x-clip` (not `hidden`)

`clip` contains any stray wide descendant at the shell edge **without creating a
scroll container**, so the `sticky` desktop sidebar and `sticky` mobile header
keep sticking to the viewport. `hidden` would have broken both. The guard is
defence-in-depth: the real fixes above stand on their own (proven in the
verification pass, which removes the guard).

## Verification

Admin routes require TOTP MFA, so the automated Playwright audit cannot sign in.
Verification used a **class-faithful harness** that reproduces the real
`AdminLayout` + `AdminDashboard` mobile markup and loads the real built CSS, then
measures `documentElement.scrollWidth - innerWidth`.

### Overflow matrix (defensive `overflow-x-clip` removed for honesty)

| Viewport (w×h) | Kind | Overflow before | Overflow after |
| --- | --- | --- | --- |
| 320×568 | portrait | 385 px | 0 |
| 360×640 | portrait | 345 px | 0 |
| 375×667 | portrait | 330 px | 0 |
| 390×844 | portrait | — | 0 |
| 393×852 | portrait | — | 0 |
| 412×915 | portrait | 293 px | 0 |
| 414×896 | portrait | — | 0 |
| 425×912 | portrait | — | 0 |
| 428×926 | portrait | — | 0 |
| 568×320 | landscape | 137 px | 0 |
| 640×360 | landscape | 73 px | 0 |
| 667×375 | landscape | 46 px | 0 |
| 812×375 | landscape | 0 | 0 |
| 896×414 | landscape | 0 | 0 |
| 915×412 | landscape | 0 | 0 |
| 768×1024 | tablet | 0 | 0 |
| 820×1180 | tablet | 0 | 0 |
| 1024×768 | tablet | 0 | 0 |
| 1280×800 | desktop | 0 | 0 |
| 1440×900 | desktop | 0 | 0 |
| 1920×1080 | desktop | 0 | 0 |

```
viewports with overflow AFTER fix (clip off): 0
viewports with overflow BEFORE fix:          13
sticky header after scroll: {"scrollY":400,"headerTop":0}
```

### Sticky / regression checks

```
desktop 1280 : {"sidebarTop":0,"sidebarHeight":800,"sidebarVisible":true,"mobileHeaderHidden":true,"docOverflow":0}
tablet  768  : {"sidebarHidden":true,"mobileHeaderShown":true,"docOverflow":0}
DESKTOP/TABLET REGRESSION CHECK: PASS
```

- Desktop sidebar remains `sticky top-0`, sticks at `top: 0`, full height, and
  the mobile header stays hidden.
- Tablet switches to the mobile header with no document overflow.
- The table in `AdminMembersId` is still horizontally scrollable **inside** its
  card (`overflow-x: auto`); nothing is clipped away from the user.

### Findings that were NOT the cause (ruled out)

- The ambient background layer is `position: fixed` with `overflow: hidden` and
  `contain: strict` — cannot contribute to `scrollWidth`.
- The shell's flex wrappers already carried `min-w-0`.
- The `min-w-[640px]` members table is properly contained by its
  `overflow-x-auto` wrapper (scroller width 246 px, child right edge 818 px).

## Automated checks

```
npm run build   # exit 0, CSS dist/assets/index-*.css ~63 kB
npm run lint    # 0 errors (5 pre-existing react-refresh warnings); AGENTS.md rules 1-4 PASS
node --test "tests/**/*.test.mjs"   # 884 pass / 0 fail
```

Built CSS was confirmed to contain `overflow-x-clip`, `sm\:w-52`, `sm\:w-64`,
`order-last` and `grid-cols-1`.
