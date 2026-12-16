import AdminMemberManager from '../components/AdminMemberManager'
import { AdminPageHeader } from '../components/admin/AdminUI'

// Active Users page: the full member directory with search/filter and account
// management actions (profile edits, admin access, Premium Member status). The
// AdminMemberManager component owns the data and every RPC; the page provides
// the workspace chrome and header.
export default function AdminUsers() {
  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Active users"
        description="Search every registered member, edit their profile, grant or revoke administrator access, and award the Premium Member badge. Select a member to review the conversations they started. Every change is written to the admin audit log."
      />
      <AdminMemberManager />
    </div>
  )
}
