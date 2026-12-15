import IdentityReviewQueue from '../components/IdentityReviewQueue'
import { AdminPageHeader } from '../components/admin/AdminUI'

// ID Verification (KYC) page: the manual review queue. Submissions are held
// until an administrator confirms the government ID matches the selfie.
export default function AdminVerification() {
  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="ID verification"
        description="Review manual identity submissions: compare the government ID against the selfie, then approve or reject with an optional note. Instant, automated checks never appear here."
      />
      <IdentityReviewQueue />
    </div>
  )
}
