import { useQueries } from "@tanstack/react-query"
import { databases } from "@/lib/appwrite"
import { Query } from "appwrite"
import {
  DATABASE_ID, SYLLABUS_COLLECTION_ID, UNITS_COLLECTION_ID, RESOURCES_COLLECTION_ID, PYQS_COLLECTION_ID,
} from "@/config/appwrite"

const publicCollections = {
  syllabus: SYLLABUS_COLLECTION_ID, units: UNITS_COLLECTION_ID,
  resources: RESOURCES_COLLECTION_ID, pyqs: PYQS_COLLECTION_ID,
}

// A failed collection must not erase or persist zeros for the other cards.
export function useCollectionStats(collections = publicCollections, scope = "public") {
  const entries = Object.entries(collections)
  const results = useQueries({
    queries: entries.map(([name, id]) => ({
      queryKey: ["collection-total", scope, name, id],
      queryFn: async () => {
        const result = await databases.listDocuments(DATABASE_ID, id, [Query.limit(1)])
        if (!Number.isSafeInteger(result.total) || result.total < 0) throw new Error("Missing collection count")
        return result.total
      },
      staleTime: 60_000,
      refetchInterval: 5 * 60_000,
      refetchOnMount: true,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    })),
  })
  return {
    data: Object.fromEntries(entries.map(([key], i) => [key, results[i].data ?? (results[i].isPending ? undefined : null)])),
    isLoading: results.every(result => result.isLoading),
  }
}
