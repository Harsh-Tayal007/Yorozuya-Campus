export default function QueryError({ message, offline, onRetry }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 py-8 text-center text-sm">
      <p className="text-foreground">{message}</p>
      {offline && <p className="text-muted-foreground">You’re offline. Reconnect to continue.</p>}
      {onRetry && (
        <button type="button" onClick={onRetry} className="rounded-lg border border-border px-4 py-2 font-medium hover:bg-muted">
          Try again
        </button>
      )}
    </div>
  )
}
