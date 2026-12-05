export type ThemePref = 'light' | 'dark' | 'system'

export const THEME_STORAGE_KEY = 'tally_theme'

export function resolveDarkMode(theme: ThemePref): boolean {
  if (theme === 'dark') return true
  if (theme === 'light') return false
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return true
}

export function getStoredTheme(): ThemePref {
  if (typeof window === 'undefined') return 'dark'
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (val === 'light' || val === 'dark' || val === 'system') return val
  } catch {
    // Ignore storage access errors
  }
  return 'dark'
}

export function applyTheme(theme: ThemePref, persist = true) {
  if (typeof document === 'undefined') return
  const dark = resolveDarkMode(theme)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', dark ? '#09090b' : '#f6f5f3')
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Ignore storage access errors
    }
  }
}
