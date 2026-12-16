import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  DARK_THEME,
  DEFAULT_THEME,
  LIGHT_THEME,
  ThemeContext,
  THEME_STORAGE_KEY,
  readStoredTheme,
  resolveTheme,
  writeStoredTheme,
} from './themeContextState'

// Owns the user's light/dark preference and nothing else. It deliberately does
// NOT touch the document: applying the theme is scoped to the member app shell
// (see src/layouts/ChatLayout.jsx), so the admin workspace, the auth screens
// and the public pages keep the bright theme they are designed for.
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readStoredTheme)

  // Another tab changing the preference updates this one too. `storage` fires
  // only in the *other* documents, which is exactly the fan-out we want.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== THEME_STORAGE_KEY) return
      setThemeState(resolveTheme(event.newValue))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setTheme = useCallback((next) => {
    const resolved = resolveTheme(next)
    setThemeState(resolved)
    writeStoredTheme(resolved)
  }, [])

  const toggleTheme = useCallback(() => {
    setThemeState((previous) => {
      const next = previous === DARK_THEME ? LIGHT_THEME : DARK_THEME
      writeStoredTheme(next)
      return next
    })
  }, [])

  const value = useMemo(() => ({
    ...DEFAULT_THEME,
    theme,
    isDark: theme === DARK_THEME,
    setTheme,
    toggleTheme,
  }), [theme, setTheme, toggleTheme])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
