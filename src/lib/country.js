// Country helpers shared by the sign-up flow and the profile screen.
//
// The authoritative country is resolved server-side during sign-up (Vercel's
// `x-vercel-ip-country` header), but a browser locale hint is sent along as a
// fallback for hosts that cannot geolocate. Both paths end up as a two-letter
// ISO 3166-1 alpha-2 code, which is what this module normalises and renders.

// Best-effort ISO 3166-1 alpha-2 code for the visitor, derived from the browser
// locale (e.g. "en-GB" -> "GB"). It is only a hint; the server's IP lookup wins
// when it is available. Returns '' when no region can be determined.
export function detectCountryHint() {
  if (typeof navigator === 'undefined') return ''
  const languages = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language]
  for (const tag of languages) {
    const region = regionFromLocale(tag)
    if (region) return region
  }
  return ''
}

function regionFromLocale(tag) {
  const value = String(tag || '').trim()
  if (!value) return ''
  try {
    // `Intl.Locale` understands script/region subtags, so "zh-Hans-CN" -> "CN".
    const region = new Intl.Locale(value).region
    if (region) return region.toUpperCase()
  } catch {
    // Engines without Intl.Locale fall through to the manual subtag scan.
  }
  // A BCP-47 region is the first two-letter subtag after the language tag.
  const parts = value.split(/[-_]/)
  for (let index = 1; index < parts.length; index += 1) {
    if (/^[A-Za-z]{2}$/.test(parts[index])) return parts[index].toUpperCase()
  }
  return ''
}

// Human-readable country name for a code, or '' when the code is unusable.
// `Intl.DisplayNames` is available in every browser the app supports and under
// Node, and falls back to the raw code elsewhere.
export function countryName(code) {
  const region = String(code || '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(region)) return ''
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(region) || region
  } catch {
    return region
  }
}

// The flag emoji for a two-letter code, built from regional indicator symbols
// (e.g. "GB" -> 🇬🇧). Returns '' when the code is unusable, so callers can skip
// the flag without rendering a broken glyph.
export function countryFlag(code) {
  const region = String(code || '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(region)) return ''
  return String.fromCodePoint(...[...region].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65))
}

