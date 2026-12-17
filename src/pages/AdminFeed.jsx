import AdminFeedManager from '../components/AdminFeedManager'
import AdminReportManager from '../components/AdminReportManager'
import { AdminPageHeader } from '../components/admin/AdminUI'

// Feed Management page: publish official posts on behalf of the platform and
// moderate member content, plus the queue of member content reports.
export default function AdminFeed() {
  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Feed management"
        description="Publish official announcements and moderate member content. Hidden and removed posts stay visible to the workspace team, and every reported item is reviewable from the queue below."
      />
      <AdminFeedManager />
      <AdminReportManager />
    </div>
  )
}
