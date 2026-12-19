const STORAGE_KEY = "uz_mascot_prefs_v1"

const DEFAULT_STATE = {
  isMinimized: false,
  isDragging: false,
  isHovered: false,
  position: null,
  bubble: {
    message: "",
    visible: false,
  },
  mascotVisible: true,
  sfxEnabled: true,
  sfxVolume: 1.0,
  character: null,
  sequenceUrls: [],
  stageSize: null,
  dock: null,
  mascotScale: 1.0,
  contextMenuOpen: false,
  contextMenuPosition: { x: 0, y: 0 },
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

export function animationUrls(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value) } catch { return [] }
  }
  return Array.isArray(value) ? value.filter(url => typeof url === "string" && url.trim()) : []
}

// Leave room on the canvas for poses. Only the standing figure is constrained
// by the window. Its transparent margins can extend beyond the viewport.
export const STANDING_FILL = 0.86
export const MENU_WIDTH = 256
export const MENU_MAX_HEIGHT = 380

export function stageMetrics(scale, viewportWidth, viewportHeight, aspect = 0.31) {
  const fraction = clamp((scale - 0.5) / 1.1, 0, 1)
  const headroom = Math.ceil(viewportHeight * 0.018)
  const fullHeight = Math.max(1, Math.min(viewportHeight - headroom - 3, (viewportWidth - 8) / aspect))
  const minimum = Math.min(144, fullHeight * 0.25)
  const bodyHeight = Math.round(minimum + (fullHeight - minimum) * fraction)
  const bodyWidth = Math.round(bodyHeight * aspect)
  const size = Math.max(1, Math.round(bodyHeight / STANDING_FILL))
  const side = Math.round((bodyWidth - size) / 2)
  const vertical = Math.round((bodyHeight - size) / 2)
  const minX = side + 4
  const minY = vertical + headroom
  return {
    width: size, height: size, viewportWidth, viewportHeight, bodyWidth, bodyHeight,
    fullBodyWidth: Math.round(fullHeight * aspect),
    minX, maxX: Math.max(minX, minX + viewportWidth - bodyWidth - 8),
    minY, maxY: Math.max(minY, minY + viewportHeight - bodyHeight - headroom - 3),
  }
}

function nearestEdge(value, low, high, start, end) {
  const distance = Math.min(value - low, high - value)
  const threshold = Math.min(150, Math.max(24, (high - low) * 0.15))
  if (distance > threshold) return null
  return value - low < high - value ? start : end
}

export class UIController {
  constructor(options = {}) {
    this.storageKey = options.storageKey ?? STORAGE_KEY
    this.listeners = new Set()
    this.speechTimer = null
    this.state = {
      ...DEFAULT_STATE,
      ...this.loadStoredPrefs(),
      bubble: { ...DEFAULT_STATE.bubble },
      contextMenuOpen: false,
      contextMenuPosition: { x: 0, y: 0 },
    }
  }

  loadStoredPrefs() {
    if (typeof window === "undefined") return {}

    try {
      const raw = window.localStorage.getItem(this.storageKey)
      if (!raw) return {}

      const parsed = JSON.parse(raw)
      return {
        isMinimized: Boolean(parsed.isMinimized),
        mascotVisible: parsed.mascotVisible !== false,
        sfxEnabled: parsed.sfxEnabled !== false,
        sfxVolume: typeof parsed.sfxVolume === "number" ? clamp(parsed.sfxVolume, 0, 1) : 1.0,
        // Older builds wrote the bundled placeholder even when no character was chosen.
        character: typeof parsed.character === "string" && parsed.character.trim() &&
          !["assistant.vrm", "/mascot/assistant.vrm"].includes(parsed.character)
          ? parsed.character : null,
        stageSize: Number.isFinite(parsed.stageSize) && parsed.stageSize > 0
          ? parsed.stageSize : 1600 * clamp(Number(parsed.mascotScale) || 1, 0.5, 1.6),
        dock: parsed.dock ? {
          x: ["left", "right"].includes(parsed.dock.x) ? parsed.dock.x : null,
          y: ["top", "bottom"].includes(parsed.dock.y) ? parsed.dock.y : null,
        } : null,
        position:
          parsed.position &&
          Number.isFinite(parsed.position.x) &&
          Number.isFinite(parsed.position.y)
            ? { x: parsed.position.x, y: parsed.position.y }
            : null,
        mascotScale:
          typeof parsed.mascotScale === "number"
            ? clamp(parsed.mascotScale, 0.5, 1.6)
            : 1.0,
        sequenceUrls: animationUrls(parsed.sequenceUrls),
      }
    } catch {
      return {}
    }
  }

  /** Public — called by InteractionController after drag ends */
  persistPrefs() {
    if (typeof window === "undefined") return

    try {
      window.localStorage.setItem(
        this.storageKey,
        JSON.stringify({
          isMinimized: this.state.isMinimized,
          mascotVisible: this.state.mascotVisible,
          sfxEnabled: this.state.sfxEnabled,
          sfxVolume: this.state.sfxVolume,
          character: this.state.character,
          position: this.state.position,
          stageSize: this.state.stageSize,
          dock: this.state.dock,
          mascotScale: this.state.mascotScale,
          sequenceUrls: this.state.sequenceUrls,
        }),
      )
    } catch {
      // Ignore — mascot continues working for the session
    }
  }

  snapshot() {
    return {
      ...this.state,
      position: this.state.position ? { ...this.state.position } : null,
      bubble: { ...this.state.bubble },
    }
  }

  emit() {
    const nextState = this.snapshot()
    this.listeners.forEach((listener) => listener(nextState))
  }

  getState() {
    return this.snapshot()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => this.listeners.delete(listener)
  }

  setHovered(isHovered) {
    this.state.isHovered = Boolean(isHovered)
    this.emit()
  }

  setDragging(isDragging) {
    this.state.isDragging = Boolean(isDragging)
    this.emit()
  }

  setMinimized(isMinimized) {
    this.state.isMinimized = Boolean(isMinimized)
    if (isMinimized) this.resetInteractions()
    this.persistPrefs()
    this.emit()
  }

  hideBubble() {
    if (this.speechTimer) {
      window.clearTimeout(this.speechTimer)
      this.speechTimer = null
    }
    this.state.bubble = { ...this.state.bubble, visible: false }
  }

  speak(message, options = {}) {
    const trimmed = String(message ?? "").trim()
    if (!trimmed) return

    const duration = options.duration ?? 2800

    if (this.speechTimer) {
      window.clearTimeout(this.speechTimer)
      this.speechTimer = null
    }

    this.state.bubble = { message: trimmed, visible: true }
    this.emit()

    if (duration > 0 && typeof window !== "undefined") {
      this.speechTimer = window.setTimeout(() => {
        this.hideBubble()
        this.emit()
      }, duration)
    }
  }

  clampPosition(position, metrics) {
    const { minX, maxX, minY, maxY } = metrics
    return {
      x: Math.round(clamp(position.x, minX, maxX)),
      y: Math.round(clamp(position.y, minY, maxY)),
    }
  }

  snapToEdge(metrics) {
    if (!this.state.position) return
    const { minX, maxX, minY, maxY } = metrics
    const { x, y } = this.clampPosition(this.state.position, metrics)
    this.state.dock = {
      x: nearestEdge(x, minX, maxX, "left", "right"),
      // At full height there is no vertical travel. Keep the last anchor for zooming out.
      y: minY === maxY ? this.state.dock?.y ?? "bottom" : nearestEdge(y, minY, maxY, "top", "bottom"),
    }
    this.ensurePosition(metrics, true)
  }

  ensurePosition(metrics, force = false) {
    const { width, minX, maxX, minY, maxY, viewportWidth, viewportHeight } = metrics
    // At the desktop breakpoint the scrollbar can leave fewer than 768 usable pixels.
    if (viewportWidth < 768 && !window.matchMedia?.("(min-width: 768px)").matches) return
    const previous = this.state.position
    const oldSize = this.state.stageSize ?? width
    if (!this.state.dock) {
      // Recover both previous square-canvas layouts once. Preserve free placement.
      const inset = oldSize > 672 ? 50 : oldSize / 2 + 12 - Math.round(oldSize * 0.12)
      const x = previous ? previous.x + oldSize / 2 : viewportWidth
      const y = previous ? previous.y + oldSize / 2 : viewportHeight
      this.state.dock = {
        x: x <= inset + 1 ? "left" : x >= viewportWidth - inset - 1 ? "right" : null,
        y: y <= inset + 1 ? "top" : y >= viewportHeight - inset - 1 ? "bottom" : null,
      }
      force = true
    }
    const dock = this.state.dock
    const offset = (oldSize - width) / 2
    const next = this.clampPosition({
      x: dock.x === "left" ? minX : dock.x === "right" ? maxX : (previous?.x ?? maxX) + offset,
      y: dock.y === "top" ? minY : dock.y === "bottom" ? maxY : (previous?.y ?? maxY) + offset,
    }, metrics)
    if (!force && previous?.x === next.x && previous.y === next.y && this.state.stageSize === width) return
    this.state.stageSize = width
    this.state.position = next
    this.persistPrefs()
    this.emit()
  }

  setPosition(position, options = {}) {
    if (!position) return

    const nextPosition = options.metrics
      ? this.clampPosition(position, options.metrics)
      : { x: Math.round(position.x), y: Math.round(position.y) }

    const prev = this.state.position
    if (prev && prev.x === nextPosition.x && prev.y === nextPosition.y) return

    this.state.position = nextPosition

    if (options.persist) {
      this.persistPrefs()
    }

    this.emit()
  }

  // ── Phase 2 pref methods ───────────────────────────────────────────────────

  setMascotVisible(visible) {
    this.state.mascotVisible = Boolean(visible)
    if (!visible) this.resetInteractions()
    this.persistPrefs()
    this.emit()
  }

  setSfxEnabled(enabled) {
    this.state.sfxEnabled = Boolean(enabled)
    this.persistPrefs()
    this.emit()
  }

  setSfxVolume(volume) {
    this.state.sfxVolume = clamp(volume, 0, 1)
    this.persistPrefs()
    this.emit()
  }

  resetInteractions() {
    this.hideBubble()
    this.state.contextMenuOpen = false
    this.state.isHovered = false
    this.state.isDragging = false
  }

  setSequenceUrls(urls) {
    this.state.sequenceUrls = animationUrls(urls)
    this.persistPrefs()
    this.emit()
  }

  setCharacter(filename) {
    if (filename !== null && (typeof filename !== "string" || !filename.trim())) return
    this.resetInteractions()
    this.state.character = filename
    this.persistPrefs()
    this.emit()
  }

  openContextMenu(x, y, metrics) {
    const { viewportWidth, viewportHeight, width, fullBodyWidth } = metrics ??
      stageMetrics(this.state.mascotScale, window.innerWidth, window.innerHeight)
    const center = this.state.position ? this.state.position.x + width / 2 : x
    // Reserve the full-size footprint. The slider must stay still under the pointer
    // while zooming, even as a docked figure grows toward the middle of the page.
    const inset = 4 + fullBodyWidth / 2
    const fullCenter = clamp(center, inset, viewportWidth - inset)
    const gap = fullBodyWidth / 2 + 16
    const left = center > viewportWidth / 2 ? fullCenter - gap - MENU_WIDTH : fullCenter + gap
    this.state.contextMenuOpen = true
    this.state.contextMenuPosition = {
      x: clamp(left, 8, Math.max(8, viewportWidth - MENU_WIDTH - 8)),
      y: clamp(y, 8, Math.max(8, viewportHeight - MENU_MAX_HEIGHT - 8)),
    }
    this.emit()
  }

  closeContextMenu() {
    this.state.contextMenuOpen = false
    this.emit()
  }

  setMascotScale(scale) {
    this.state.mascotScale = clamp(scale, 0.5, 1.6)
    this.persistPrefs()
    this.emit()
  }

  adjustMascotScale(delta) {
    this.setMascotScale(this.state.mascotScale + delta)
  }

  destroy() {
    this.hideBubble()
    this.listeners.clear()
  }
}

export default UIController
