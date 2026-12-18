export default function TypingIndicator({ users = [] }) {
  if (!Array.isArray(users) || users.length === 0) return null
  const name = String(users[0]?.name || '').trim() || 'User'
  const label = users.length > 1 ? 'Several people are typing...' : `${name} is typing...`

  return (
    <div
      role="status"
      aria-live="polite"
      className="chat-enter mb-2 flex items-center gap-2 px-1 text-xs text-muted-foreground"
    >
      <span>{label}</span>
      <span aria-hidden="true" className="inline-flex items-end gap-1">
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className="h-1.5 w-1.5 rounded-full bg-muted-foreground/70 animate-bounce"
            style={{ animationDelay: `${dot * 140}ms`, animationDuration: '900ms' }}
          />
        ))}
      </span>
    </div>
  )
}
