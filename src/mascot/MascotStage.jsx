import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import MascotEngine from "./MascotEngine"
import InteractionController from "./InteractionController"
import MascotContextMenu from "./MascotContextMenu"
import { mascotUI, useMascotAssets } from "./useMascot"
import { animationUrls, stageMetrics } from "./UIController"

// The site's stable scrollbar gutter can consume space even without a scrollbar.
const viewport = () => ({
  width: Math.floor(document.documentElement.getBoundingClientRect().width),
  height: window.innerHeight,
})

export default function MascotStage({ model, state, interactionRef, adminDefaults, forceDefaults, retry, reset }) {
  const canvas = useRef(null)
  const engine = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const [screen, setScreen] = useState(viewport)
  const [aspect, setAspect] = useState(undefined)
  const { data: assets = [] } = useMascotAssets()
  const character = assets.find(asset => asset.fileUrl === model)
  const config = useRef(adminDefaults)
  const metrics = useMemo(() => stageMetrics(state.mascotScale, screen.width, screen.height, aspect),
    [state.mascotScale, screen, aspect])
  const sequence = useMemo(() => {
    if (forceDefaults || !state.sequenceUrls.length) return animationUrls(adminDefaults.default_animations)
    return state.sequenceUrls.slice(0, adminDefaults.max_loop_animations || 5)
  }, [forceDefaults, state.sequenceUrls, adminDefaults.default_animations, adminDefaults.max_loop_animations])

  useLayoutEffect(() => {
    config.current = character?.interaction_config
      ? { ...adminDefaults, interaction_config: character.interaction_config }
      : adminDefaults
  }, [adminDefaults, character])

  useLayoutEffect(() => {
    const shell = canvas.current.closest(".mascot-shell")
    shell.classList.add("is-sizing")
    mascotUI.ensurePosition(metrics)
    if (ready) engine.current.resize(metrics.width, metrics.height)
    const frame = requestAnimationFrame(() => shell.classList.remove("is-sizing"))
    return () => cancelAnimationFrame(frame)
  }, [metrics, ready])

  useEffect(() => {
    const resize = () => {
      const next = viewport()
      if (screen.width === next.width && screen.height === next.height) return
      setScreen(next)
      if (mascotUI.getState().contextMenuOpen) mascotUI.closeContextMenu()
    }
    window.addEventListener("resize", resize)
    const observer = new ResizeObserver(resize)
    observer.observe(document.documentElement)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", resize)
    }
  }, [screen])

  // Each stage owns one canvas and one renderer. Switching models gives the
  // next renderer a fresh canvas even if the previous load is still pending.
  useEffect(() => {
    const instance = new MascotEngine({ canvas: canvas.current, modelUrl: model })
    engine.current = instance
    const sync = () => instance.setPaused(document.visibilityState !== "visible")
    const frame = requestAnimationFrame(async () => {
      try {
        await instance.init()
        if (instance.disposed) return
        document.addEventListener("visibilitychange", sync)
        setAspect(instance.standingAspect)
        sync()
        setReady(true)
      } catch {
        if (instance.disposed) return
        instance.dispose()
        setError(true)
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("visibilitychange", sync)
      engine.current = null
      instance.dispose()
    }
  }, [model])

  useEffect(() => {
    if (ready) engine.current.loadSequence(sequence)
  }, [sequence, ready])

  useEffect(() => {
    if (!ready) return
    const instance = engine.current
    const controller = new InteractionController({
      engine: instance,
      uiController: mascotUI,
      getShellMetrics: () => {
        const { width, height } = viewport()
        return stageMetrics(mascotUI.getState().mascotScale, width, height, instance.standingAspect)
      },
      getInteractionConfig: () => config.current,
    })
    interactionRef.current = controller
    const play = event => instance.playAnimationUrl(event.detail?.url)
    window.addEventListener("mascot-play-vrma", play)
    controller.playWelcome()
    return () => {
      interactionRef.current = null
      window.removeEventListener("mascot-play-vrma", play)
      controller.destroy()
    }
  }, [ready, interactionRef])

  const size = metrics.width + "px"
  const flip = state.position && state.position.x + metrics.width / 2 < screen.width / 2
  const stageTop = state.position?.y ?? 0
  const bubbleTop = Math.max(10, Math.min(screen.height - 88, stageTop + metrics.height * 0.15))
  return (
    <aside
      className={["mascot-shell", state.isHovered && "is-hovered", state.isDragging && "is-dragging"].filter(Boolean).join(" ")}
      style={{
        left: state.position?.x, top: state.position?.y,
        "--mascot-shell-width": size, "--mascot-stage-width": size, "--mascot-stage-height": size,
        "--mascot-bubble-gap": Math.max(30, metrics.bodyWidth / 2 + 12) + "px",
      }}
      aria-live="polite"
    >
      <div className="mascot-stage">
        <canvas ref={canvas} className="mascot-canvas" aria-label="Interactive 3D mascot" />
        {!ready && (
          <div className="mascot-stage-overlay" style={{
            left: Math.max(0, -(state.position?.x ?? 0)),
            right: Math.max(0, (state.position?.x ?? 0) + metrics.width - screen.width),
            top: Math.max(0, -stageTop),
            bottom: Math.max(0, stageTop + metrics.height - screen.height),
          }}>
            <div className={error ? "mascot-status-card is-error" : "mascot-status-card"}>
              {error ? (
                <>
                  <strong>Couldn’t load the 3D companion</strong>
                  <button onClick={retry}>Retry</button>
                  {reset && <button onClick={reset}>Use default character</button>}
                </>
              ) : (
                <>
                  <span className="mascot-spinner" aria-hidden="true" />
                  <span>Loading your assistant…</span>
                </>
              )}
              <button onClick={() => mascotUI.setMinimized(true)}>Minimize</button>
            </div>
          </div>
        )}
      </div>
      <div className={["mascot-bubble", state.bubble.visible && !state.contextMenuOpen && "is-visible", flip && "bubble-flip-right"].filter(Boolean).join(" ")}
        style={{ top: bubbleTop - stageTop, maxHeight: screen.height - bubbleTop - 8 }}
        aria-hidden={!state.bubble.visible || state.contextMenuOpen}>
        {state.bubble.message}
      </div>
      {ready && state.contextMenuOpen && (
        <MascotContextMenu uiState={{ ...state, character: model }} uiController={mascotUI} metrics={metrics}
          adminDefaults={adminDefaults} assets={assets} forceDefaults={forceDefaults} />
      )}
    </aside>
  )
}
