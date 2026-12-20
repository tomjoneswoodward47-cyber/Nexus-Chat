import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../lib/authContextState'
import {
  getMaintenanceSetting,
  isMaintenanceAvailable,
  isUserUnderMaintenance,
  readCachedMaintenance,
  subscribeMaintenance,
} from '../lib/maintenance'
import MaintenancePage from '../pages/MaintenancePage'

// Wraps the signed-in /app surface. While an operator has maintenance enabled —
// globally or for this member — it renders the MaintenancePage in place of the
// app, so there is nowhere to navigate and no route that can be reached until
// the lock is lifted. Admins are never gated so they can always switch it off.
//
// The gate fails open: a transient read error leaves the app usable rather than
// locking everyone out because of a network blip.
export default function MaintenanceGate({ children }) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const cached = readCachedMaintenance()
  const [maintenance, setMaintenance] = useState(() => (cached?.enabled ? { ...cached, targeted: false } : null))
  const [checking, setChecking] = useState(false)

  const evaluate = useCallback(async () => {
    if (!user?.id || isAdmin || !isMaintenanceAvailable()) {
      setMaintenance(null)
      return
    }
    setChecking(true)
    try {
      const setting = await getMaintenanceSetting()
      if (setting.enabled) {
        setMaintenance({ ...setting, targeted: false })
        return
      }
      const targeted = await isUserUnderMaintenance(user.id)
      setMaintenance(targeted ? { enabled: true, title: '', message: '', eta: '', targeted: true } : null)
    } catch {
      // Fail open — a failed check must not lock the app.
    } finally {
      setChecking(false)
    }
  }, [user?.id, isAdmin])

  useEffect(() => { evaluate() }, [evaluate])

  useEffect(() => {
    if (!user?.id || isAdmin) return undefined
    return subscribeMaintenance(() => { evaluate() })
  }, [user?.id, isAdmin, evaluate])

  if (maintenance?.enabled) {
    return <MaintenancePage maintenance={maintenance} onRetry={checking ? undefined : evaluate} />
  }

  return children
}
