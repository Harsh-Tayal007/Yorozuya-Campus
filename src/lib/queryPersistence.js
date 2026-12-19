import { defaultShouldDehydrateQuery } from "@tanstack/react-query"

const forumKeys = new Set(["replies", "threads", "thread"])

export function shouldPersistQuery(query) {
  // Keep TanStack's success-only rule. Pending promises cannot survive JSON storage.
  return defaultShouldDehydrateQuery(query) && !forumKeys.has(query.queryKey[0])
}
