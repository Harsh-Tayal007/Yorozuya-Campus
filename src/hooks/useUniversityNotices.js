import { useQuery } from "@tanstack/react-query"
import { fetchUniversityNotices } from "@/services/university/noticesService"

const REFRESH_INTERVAL_MS = 30 * 60_000
const STALE_RETRY_MS = 60_000

export function useUniversityNotices(universityId, noticesUrl) {
  return useQuery({
    queryKey: ["university-notices", universityId, noticesUrl],
    queryFn: () => fetchUniversityNotices({ universityId, noticesUrl }),
    enabled: Boolean(universityId && noticesUrl),
    staleTime: (query) => query.state.data?.stale ? 0 : REFRESH_INTERVAL_MS,
    refetchInterval: (query) => query.state.data?.stale ? STALE_RETRY_MS : REFRESH_INTERVAL_MS,
    refetchOnMount: true,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    retry: 1,
  })
}
