import { createContext, useContext } from 'react'

// The theme preference lives in one place and is read through this context, so
// the toggle, the persistence layer and the surface that applies the class can
// never drift apart. It is kept in a `.jsx` module with no component so the
// provider file stays fast-refresh friendly (see SettingsContext).
export const THEME_STORAGE_KEY = 'nexus-theme'
export const LIGHT_THEME = 'light'
export const DARK_THEME = 'dark'

export const DEFAULT_THEME = {
  theme: LIGHT_THEME,
  isDark: false,
  setTheme: () => {},
  toggleTheme: () => {},
}

export const ThemeContext = createContext(DEFAULT_THEME)

export function useTheme() {
  return useContext(ThemeContext)
}

// Only the two known values are ever honoured: an absent, unreadable or
// corrupted entry resolves to the light default rather than painting a
// half-themed page. Storage access is wrapped because it throws outright in
// some privacy modes.
export function readStoredTheme() {
  if (typeof window === 'undefined') return LIGHT_THEME
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === DARK_THEME ? DARK_THEME : LIGHT_THEME
  } catch {
    return LIGHT_THEME
  }
}

export function writeStoredTheme(theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage can be unavailable (private mode / quota). The remembered theme
    // still applies for this session; it just will not survive a reload.
  }
}

export function resolveTheme(value) {
  return value === DARK_THEME ? DARK_THEME : LIGHT_THEME
}
