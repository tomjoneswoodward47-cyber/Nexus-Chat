// Central icon registry.
//
// The app draws glyphs from two icon sets: lucide-react (the admin workspace and
// most screens) and @heroicons/react (the member navigation and auth pages).
// Instead of importing from both everywhere, screens resolve a glyph by a
// stable, semantic name through this module. That keeps sizing, colour (icons
// inherit `currentColor`, i.e. the semantic tokens) and the accessible-name
// convention in one place, and lets the underlying set change without touching
// call sites.
//
// No new dependency is added: this only unifies the two sets already installed.

import {
  Activity,
  Bell,
  Contact,
  Database,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Megaphone,
  Menu,
  MoreHorizontal,
  RefreshCw,
  Rocket,
  Rss,
  ShieldCheck,
  Sun,
  Moon,
  Users,
  Wrench,
  X,
} from 'lucide-react'
import {
  ArrowDownTrayIcon,
  ArrowRightOnRectangleIcon,
  ChatBubbleLeftRightIcon,
  Cog6ToothIcon,
  HomeIcon,
  KeyIcon,
  LockClosedIcon,
  RssIcon,
  UserGroupIcon,
  UserPlusIcon,
} from '@heroicons/react/24/solid'

export const ICONS = {
  // Admin workspace sections (lucide).
  dashboard: LayoutDashboard,
  schemas: Database,
  deployment: Rocket,
  maintenance: Wrench,
  users: Users,
  members: Contact,
  feed: Rss,
  verification: ShieldCheck,
  diagnostics: Activity,
  notifications: Bell,
  // Member navigation (heroicons solid).
  chats: ChatBubbleLeftRightIcon,
  feeds: RssIcon,
  contacts: UserGroupIcon,
  settings: Cog6ToothIcon,
  home: HomeIcon,
  download: ArrowDownTrayIcon,
  register: UserPlusIcon,
  login: LockClosedIcon,
  help: KeyIcon,
  // System notifications: a bell for the surface, a megaphone for announcements.
  bell: Bell,
  megaphone: Megaphone,
  // Chrome and actions.
  'sign-out': ArrowRightOnRectangleIcon,
  logout: LogOut,
  // Theme toggle. Each name is the theme the control switches *to*, so the
  // glyph always previews the outcome of pressing it.
  'theme-light': Sun,
  'theme-dark': Moon,
  close: X,
  menu: Menu,
  more: MoreHorizontal,
  refresh: RefreshCw,
  rocket: Rocket,
  loader: LoaderCircle,
}

// One size scale shared by every glyph so icons line up across the app.
export const ICON_SIZES = {
  xs: 'h-3.5 w-3.5',
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-6 w-6',
  xl: 'h-8 w-8',
}

// Resolves a glyph by name. Passing `title` gives the icon an accessible name
// (used when the icon carries meaning on its own); without one the glyph is
// decorative and hidden from assistive technology, which is correct for every
// icon that sits beside a visible text label. Every glyph carries the shared
// `.nx-glow` (a `currentColor`-tracked drop-shadow), so icons across the app
// glow with one consistent intensity and always match their surrounding UI.
// Pass `glow={false}` to opt a glyph out (e.g. a dense icon grid).
export default function Icon({ name, size = 'md', className = '', title, glow = true, ...rest }) {
  const Glyph = ICONS[name]
  if (!Glyph) return null
  const accessibility = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': 'true' }
  return (
    <Glyph
      className={`${ICON_SIZES[size] || ICON_SIZES.md} ${glow ? 'nx-glow' : ''} ${className}`.trim()}
      {...accessibility}
      {...rest}
    />
  )
}
