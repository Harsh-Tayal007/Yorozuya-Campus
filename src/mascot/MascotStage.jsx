import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import MascotEngine from "./MascotEngine"
import InteractionController from "./InteractionController"
import MascotContextMenu from "./MascotContextMenu"
import { mascotUI, useMascotAssets } from "./useMascot"
import { animationUrls, stageMetrics } from "./UIController"

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })

export default function MascotStage({ model, state, interactionRef, adminDefaults, forceDefaults, retry, reset }) {
  const canvas = useRef(null)
  const engine = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const [screen, setScreen] = useState(viewport)
  const { data: assets = [] } = useMascotAssets()
  const character = assets.find(asset => asset.fileUrl === model)
  const config = useRef(adminDefaults)
  const metrics = useMemo(() => stageMetrics(state.mascotScale, screen.width, screen.height),
    [state.mascotScale, screen])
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
    mascotUI.ensurePosition(metrics)
    engine.current?.resize(metrics.width, metrics.height)
  }, [metrics])

  useEffect(() => {
    const resize = () => {
      setScreen(viewport())
      if (mascotUI.getState().contextMenuOpen) mascotUI.closeContextMenu()
    }
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [])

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
      getShellMetrics: () => stageMetrics(mascotUI.getState().mascotScale, window.innerWidth, window.innerHeight),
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
  return (
    <aside
      className={["mascot-shell", state.isHovered && "is-hovered", state.isDragging && "is-dragging"].filter(Boolean).join(" ")}
      style={{
        left: state.position?.x, top: state.position?.y,
        "--mascot-shell-width": size, "--mascot-stage-width": size, "--mascot-stage-height": size,
      }}
      aria-live="polite"
    >
      <div className="mascot-stage">
        <canvas ref={canvas} className="mascot-canvas" aria-label="Interactive 3D mascot" />
        {!ready && (
          <div className="mascot-stage-overlay">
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
      <div className={["mascot-bubble", state.bubble.visible && "is-visible", flip && "bubble-flip-right"].filter(Boolean).join(" ")}
        aria-hidden={!state.bubble.visible}>
        {state.bubble.message}
      </div>
      {ready && state.contextMenuOpen && (
        <MascotContextMenu uiState={{ ...state, character: model }} uiController={mascotUI}
          adminDefaults={adminDefaults} assets={assets} forceDefaults={forceDefaults} />
      )}
    </aside>
  )
}
