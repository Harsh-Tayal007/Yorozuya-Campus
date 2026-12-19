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

export function stageMetrics(scale, viewportWidth, viewportHeight) {
  const size = Math.max(1, Math.min(Math.round(420 * scale), viewportWidth - 24, viewportHeight - 24))
  // The fitted model fills about 70% of the transparent, square canvas.
  const padding = 12 - Math.round(size * 0.12)
  return { width: size, height: size, padding, bottomPadding: padding, viewportWidth, viewportHeight }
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

  clampPosition(position, metrics = {}) {
    if (!position) return null

    const viewportWidth = metrics.viewportWidth ?? window.innerWidth
    const viewportHeight = metrics.viewportHeight ?? window.innerHeight
    const padding = metrics.padding ?? 16
    const bottomPadding = metrics.bottomPadding ?? 88
    const width = metrics.width ?? 0
    const height = metrics.height ?? 0

    return {
      x: Math.round(
        clamp(position.x, padding, Math.max(padding, viewportWidth - width - padding)),
      ),
      y: Math.round(
        clamp(position.y, padding, Math.max(padding, viewportHeight - height - bottomPadding)),
      ),
    }
  }

  snapToEdge(metrics = {}) {
    if (!this.state.position) return

    const viewportWidth = metrics.viewportWidth ?? window.innerWidth
    const viewportHeight = metrics.viewportHeight ?? window.innerHeight
    const width = metrics.width ?? 420
    const height = metrics.height ?? 420
    const padding = metrics.padding ?? 12
    const bottomPadding = metrics.bottomPadding ?? 12

    const minX = padding
    const maxX = Math.max(padding, viewportWidth - width - padding)
    const maxY = Math.max(padding, viewportHeight - height - bottomPadding)

    const distLeft = this.state.position.x - minX
    const distRight = maxX - this.state.position.x
    const distBottom = maxY - this.state.position.y

    const SNAP_THRESHOLD = 150 // pixels

    let newX = this.state.position.x
    let newY = this.state.position.y

    // Magnetic snap to left/right
    if (distLeft < SNAP_THRESHOLD && distLeft < distRight) {
      newX = minX
    } else if (distRight < SNAP_THRESHOLD) {
      newX = maxX
    }

    // Magnetic snap to bottom
    if (distBottom < SNAP_THRESHOLD) {
      newY = maxY
    }

    if (newX !== this.state.position.x || newY !== this.state.position.y) {
      this.state.position = { x: newX, y: newY }
      this.persistPrefs()
      this.emit()
    }
  }

  ensurePosition(metrics = {}) {
    const {
      width = 420, height = 420, padding = 12, bottomPadding = 12,
      viewportWidth = window.innerWidth, viewportHeight = window.innerHeight,
    } = metrics
    // A resize event may arrive just before the desktop media query unmounts us.
    if (viewportWidth < 768) return
    const previous = this.state.position
    const offset = ((this.state.stageSize ?? width) - width) / 2
    const next = previous
      ? { x: previous.x + offset, y: previous.y + offset }
      : { x: viewportWidth - width - padding, y: viewportHeight - height - bottomPadding }
    const clamped = this.clampPosition(next, { width, height, padding, bottomPadding, viewportWidth, viewportHeight })
    if (previous?.x === clamped.x && previous.y === clamped.y && this.state.stageSize === width) return
    this.state.stageSize = width
    this.state.position = clamped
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

  openContextMenu(x, y) {
    // Clamp menu position to viewport so it never renders off-screen
    const menuW = 260
    const menuH = 380
    this.state.contextMenuOpen = true
    this.state.contextMenuPosition = {
      x: clamp(x, 4, window.innerWidth - menuW - 4),
      y: clamp(y, 4, Math.max(4, window.innerHeight - menuH - 4)),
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