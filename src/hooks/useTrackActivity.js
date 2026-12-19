import { useEffect, useRef } from "react"
import { useLocation } from "react-router-dom"
import { useAuth } from "@/context/AuthContext"
import { statsBatcher } from "@/services/shared/statsBatcher"

export function useTrackActivity() {
  const { pathname } = useLocation()
  const { currentUser, isLoading } = useAuth()
  const userId = currentUser?.$id
  const lastPage = useRef(null)
  const lastActive = useRef(null)

  useEffect(() => {
    if (pathname === "/oauth/callback") return
    if (isLoading && /^\/(admin|dashboard|login|signup|complete-profile)(\/|$)/.test(pathname)) return
    // Navigate can replace browser history before React commits the next
    // transition. Ignore that intermediate path and StrictMode remounts.
    const timer = setTimeout(() => {
      if (window.location.pathname === pathname && pathname !== lastPage.current) {
        lastPage.current = pathname
        statsBatcher.push({ type: "view" })
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [pathname, isLoading])

  useEffect(() => {
    if (isLoading || !userId) return
    const record = () => {
      if (document.visibilityState === "hidden") return
      const key = userId + ":" + new Date().toISOString().slice(0, 10)
      if (key !== lastActive.current && statsBatcher.push({ type: "active", userId })) {
        lastActive.current = key
      }
    }
    record()
    document.addEventListener("visibilitychange", record)
    window.addEventListener("pointerdown", record)
    window.addEventListener("keydown", record)
    return () => {
      document.removeEventListener("visibilitychange", record)
      window.removeEventListener("pointerdown", record)
      window.removeEventListener("keydown", record)
    }
  }, [userId, isLoading, pathname])
}
