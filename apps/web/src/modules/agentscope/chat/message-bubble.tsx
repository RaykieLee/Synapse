export function MessageBubble({
  role,
  text,
  timestamp,
}: {
  role: 'user' | 'assistant'
  text: string
  timestamp?: string
}) {
  const user = role === 'user'
  return (
    <article
      className={`max-w-[90%] min-w-0 rounded-lg border px-4 py-3 ${user ? 'ml-auto bg-primary/5' : 'mr-auto bg-card'}`}
    >
      <header className='mb-2 flex items-center justify-between gap-3 text-xs text-muted-foreground'>
        <span>{user ? '我' : '智能体'}</span>
        {timestamp && (
          <time dateTime={timestamp}>
            {new Date(timestamp).toLocaleString()}
          </time>
        )}
      </header>
      <p className='text-sm break-words whitespace-pre-wrap'>{text}</p>
    </article>
  )
}
