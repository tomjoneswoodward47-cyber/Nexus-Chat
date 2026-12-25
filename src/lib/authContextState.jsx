import { createContext, useContext } from 'react'

export const DEFAULT_AUTH = {
  user: null,
  loading: true,
  // Structured, retryable bootstrap failure (or null). The guards render a
  // Retry / Sign out escape hatch while it is set.
  authError: null,
  retryAuth: () => {},
  // Offline escape hatch: only offered when a *previously validated* profile is
  // cached and the failure was a transient timeout. Continuing hydrates that
  // cached profile so a flaky connection never traps the member on the splash.
  offline: false,
  canContinueOffline: false,
  continueOffline: () => {},
  login: async () => { throw new Error('Account services are still loading. Please try again.') },
  logout: async () => {},
  register: async () => { throw new Error('Account services are still loading. Please try again.') },
  verifyEmailCode: async () => { throw new Error('Account services are still loading. Please try again.') },
  resendVerificationCode: async () => { throw new Error('Account services are still loading. Please try again.') },
  updateProfile: async () => {},
  requestPasswordReset: async () => { throw new Error('Account services are still loading. Please try again.') },
  resetPassword: async () => { throw new Error('Account services are still loading. Please try again.') },
  deleteAccount: async () => {},
}

export const AuthContext = globalThis.__nexusAuthContext ||
  (globalThis.__nexusAuthContext = createContext(DEFAULT_AUTH))

export function useAuth() {
  return useContext(AuthContext) || DEFAULT_AUTH
}
