import { Link } from 'react-router-dom'
import AmbientBackground from '../components/AmbientBackground'

export default function PageNotFound() {
  return (
    <div className="relative flex flex-col items-center justify-center min-h-screen p-4">
      <AmbientBackground seed={83} />
      <h1 className="text-4xl font-bold mb-4">404 - Page Not Found</h1>
      <p className="mb-6">The page you&apos;re looking for doesn&apos;t exist.</p>
      <Link to="/" className="text-primary hover:underline">
        Go back home
      </Link>
    </div>
  )
}
