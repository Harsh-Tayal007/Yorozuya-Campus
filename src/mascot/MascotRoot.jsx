import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { mascotUI, useMascot } from "./useMascot"
import "./mascot.css"

// A missing optional chunk (for example after an offline reload) must not
// send the entire application to the page-level error boundary.
function StageUnavailable() {
  return (
    <button className="mascot-launcher" onClick={() => mascotUI.setMinimized(true)}>
      Companion unavailable. Minimize and reload the page to retry.
    </button>
  )
}

const MascotStage = lazy(() => import("./MascotStage").catch(() => ({ default: StageUnavailable })))
const desktopQuery = "(min-width: 768px) and (not (pointer: coarse))"

export default function MascotRoot() {
  const { state, visible, locked, blocked, forceDefaults, adminDefaults, setUserPref } = useMascot()
  const interactionRef = useRef(null)
  const [desktop, setDesktop] = useState(() => window.matchMedia(desktopQuery).matches)
  const [idle, setIdle] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const media = window.matchMedia(desktopQuery)
    const update = () => setDesktop(media.matches)
    media.addEventListener("change", update)
    update()
    return () => media.removeEventListener("change", update)
  }, [])

  useEffect(() => {
    if (!desktop || idle) return
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(() => setIdle(true), { timeout: 1800 })
      return () => window.cancelIdleCallback(id)
    }
    const id = setTimeout(() => setIdle(true), 900)
    return () => clearTimeout(id)
  }, [desktop, idle])

  // Keep the settings command available during loading, errors and minimization.
  useEffect(() => {
    const hide = (event) => {
      if (locked || blocked) return
      const permanent = Boolean(event.detail?.permanent || forceDefaults)
      const finish = () => {
        mascotUI.setMascotVisible(false)
        if (permanent) setUserPref("mascot_enabled", false)
        window.dispatchEvent(new CustomEvent("mascot-hide-confirm", { detail: { permanent } }))
      }
      if (interactionRef.current) interactionRef.current.sayGoodbye(finish, permanent)
      else finish()
    }
    const shortcut = (event) => {
      if (!desktop || locked || blocked || event.repeat || event.defaultPrevented ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "m") return
      event.preventDefault()
      if (!visible || mascotUI.getState().isMinimized) {
        mascotUI.setMinimized(false)
        mascotUI.setMascotVisible(true)
        if (!visible) setUserPref("mascot_enabled", true)
      } else {
        hide(event)
      }
    }
    window.addEventListener("mascot-hide-request", hide)
    window.addEventListener("keydown", shortcut)
    return () => {
      window.removeEventListener("mascot-hide-request", hide)
      window.removeEventListener("keydown", shortcut)
    }
  }, [desktop, visible, locked, blocked, forceDefaults, setUserPref])

  if (!desktop || !visible) return null
  if (state.isMinimized) {
    return (
      <button className="mascot-launcher" onClick={() => mascotUI.setMinimized(false)}>
        <span className="mascot-launcher-dot" aria-hidden="true" />
        <span className="mascot-launcher-copy"><strong>Yorozuya Mate</strong><small>Restore companion</small></span>
      </button>
    )
  }
  if (!idle) return null

  const defaultModel = adminDefaults.default_character || "/mascot/assistant.vrm"
  const model = forceDefaults ? defaultModel : state.character || defaultModel

  return (
    <Suspense fallback={null}>
      <MascotStage
        key={model + ":" + attempt}
        model={model}
        state={state}
        interactionRef={interactionRef}
        adminDefaults={adminDefaults}
        forceDefaults={forceDefaults}
        retry={() => setAttempt(n => n + 1)}
        reset={model !== defaultModel ? () => mascotUI.setCharacter(null) : null}
      />
    </Suspense>
  )
}
