import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useUIPrefs } from "@/context/UIPrefsContext"
import { databases, Query } from "@/lib/appwrite"
import { DATABASE_ID, MASCOT_ASSETS_COLLECTION_ID } from "@/config/appwrite"
import UIController from "./UIController"

// Settings remain usable even while the 3D stage is unmounted.
export const mascotUI = new UIController()

export function useMascot() {
  const [state, setState] = useState(() => mascotUI.getState())
  useEffect(() => mascotUI.subscribe(setState), [])
  const { adminDefaults, disabled, resolved, adminLoading, globallyLocked, userLocked, stalePrefs, setUserPref } = useUIPrefs()
  const locked = globallyLocked || userLocked
  const blocked = adminLoading || disabled.mascotEnabled || resolved.minimalist
  const visible = !blocked && resolved.mascotEnabled && (locked || stalePrefs || state.mascotVisible)

  function setVisible(show) {
    if (blocked || locked) return
    if (show) {
      mascotUI.setMascotVisible(true)
      setUserPref("mascot_enabled", true)
    } else {
      window.dispatchEvent(new CustomEvent("mascot-hide-request", { detail: { permanent: true } }))
    }
  }

  return {
    state, visible, setVisible, locked, blocked, adminDefaults,
    disabled, resolved, setUserPref, forceDefaults: locked || stalePrefs,
  }
}

export function useMascotAssets() {
  return useQuery({
    queryKey: ["mascot-assets"],
    queryFn: async () => {
      const res = await databases.listDocuments(DATABASE_ID, MASCOT_ASSETS_COLLECTION_ID, [Query.limit(100)])
      return res.documents
    },
    staleTime: 60_000,
    retry: 1,
  })
}
