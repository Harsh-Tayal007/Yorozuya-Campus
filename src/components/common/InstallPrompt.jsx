import { useEffect, useState } from "react"
import { useLocation } from "react-router-dom"
import { EllipsisVertical, Share, X } from "lucide-react"
import { usePWAInstall } from "@/hooks/usePWAInstall"
import { useSidebar } from "@/context/SidebarContext"
import CookieNotice from "./auth/CookieNotice"

function Instructions({ platform, inApp }) {
  const ios = platform === "ios"
  return (
    <ol className="mt-3 space-y-2 list-decimal pl-5 text-sm leading-5 text-slate-700 dark:text-slate-200">
      {inApp && <li>Open this page in {ios ? "Safari" : "Chrome"} first.</li>}
      <li>{ios
        ? <>In Safari, tap <Share size={16} className="inline align-text-bottom" aria-hidden /> <strong>Share</strong>. It may be in the page menu.</>
        : <>Open the browser menu <EllipsisVertical size={16} className="inline align-text-bottom" aria-hidden />.</>}</li>
      <li>Choose <strong>Add to Home Screen</strong>{ios ? "." : <> or <strong>Install app</strong>.</>}</li>
      <li>{ios
        ? <>Enable <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</>
        : <>Confirm with <strong>Install</strong> or <strong>Add</strong>.</>}</li>
    </ol>
  )
}

export default function InstallPrompt() {
  const { available, manual, native, busy, platform, inApp, canSuggest, install, dismiss } = usePWAInstall()
  const [cookieDone, setCookieDone] = useState(false)
  const [show, setShow] = useState(false)
  const { isOpen, isMobile } = useSidebar()
  const { pathname } = useLocation()
  const drawerOpen = isOpen && isMobile
  const eligible = cookieDone && canSuggest && !drawerOpen &&
    ["/", "/about", "/universities", "/dashboard", "/forum", "/updates"].includes(pathname)

  useEffect(() => {
    if (!eligible) return
    const timer = setTimeout(() => setShow(true), 3000)
    return () => clearTimeout(timer)
  }, [eligible])

  const visible = available && !busy && !drawerOpen && (manual || (eligible && show))
  useEffect(() => {
    if (!visible) return
    const close = event => {
      if (event.key === "Escape") dismiss()
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [visible, dismiss])

  if (drawerOpen) return null
  if (!cookieDone && !manual) return <CookieNotice onDismissed={setCookieDone} />
  if (!visible) return null

  return (
    <aside aria-label="Install Unizuya" aria-live="polite"
      className="fixed z-[99989] inset-x-3 mx-auto max-w-sm overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-950 shadow-[0_14px_52px_rgba(15,23,42,0.20)] dark:border-white/10 dark:bg-slate-900 dark:text-white"
      style={{ bottom: "calc(12px + env(safe-area-inset-bottom, 0px))", maxHeight: "78vh" }}>
      <div className="flex items-center gap-3">
        <img src="/pwa-192.png" width="44" height="44" className="shrink-0 rounded-xl" alt="" />
        <div className="flex-1">
          <h2 className="text-base font-semibold leading-5">{manual ? "Add to Home Screen" : "Install Unizuya"}</h2>
          <p className="mt-1 text-xs leading-4 text-slate-600 dark:text-slate-300">Open your campus tools in one tap.</p>
        </div>
        <button type="button" aria-label="Dismiss install reminder" onClick={dismiss}
          className="grid size-11 -mr-2 place-items-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10">
          <X size={18} />
        </button>
      </div>
      {manual && !native && <Instructions platform={platform} inApp={inApp} />}
      <div className="flex items-center gap-2 mt-3">
        {(!manual || native) && (
          <button type="button" onClick={dismiss}
            className="min-h-11 rounded-xl px-3 text-sm font-medium hover:bg-slate-100 dark:hover:bg-white/10">Not now</button>
        )}
        <button type="button" onClick={manual && !native ? dismiss : install}
          className="min-h-11 flex-1 rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700">
          {native ? "Install" : manual ? "Got it" : "Add to Home Screen"}
        </button>
      </div>
    </aside>
  )
}
