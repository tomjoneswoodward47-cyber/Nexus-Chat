export function buildBrowserConfigChecks(env = {}) {
  const checks = [
    { service: 'Supabase', key: 'VITE_SUPABASE_URL', configured: Boolean(env.VITE_SUPABASE_URL) },
    {
      service: 'Supabase',
      key: 'VITE_SUPABASE_ANON_KEY',
      configured: Boolean(env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY),
    },
  ]

  if ((env.VITE_AUTH_PROVIDER || 'supabase') === 'appwrite') {
    checks.push(
      { service: 'Appwrite', key: 'VITE_APPWRITE_ENDPOINT', configured: Boolean(env.VITE_APPWRITE_ENDPOINT) },
      { service: 'Appwrite', key: 'VITE_APPWRITE_PROJECT_ID', configured: Boolean(env.VITE_APPWRITE_PROJECT_ID) },
    )
  }

  return checks
}
