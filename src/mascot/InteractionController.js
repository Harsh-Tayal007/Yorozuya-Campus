import AssetCacheManager from "./AssetCacheManager.js"
import { readInteractions } from "./mascotConfig.js"

const CLICK_DISTANCE_MOUSE = 8   // slightly tighter — reduces accidental drags
const CLICK_DISTANCE_TOUCH = 16
const HOVER_SPEECH_COOLDOWN = 12000

// Delay (ms) to wait for the hide/goodbye animation to finish before closing
const GOODBYE_ANIM_DURATION = 2600

export class InteractionController {
  constructor(options) {
    this.engine = options.engine
    this.uiController = options.uiController
    this.getShellMetrics = options.getShellMetrics
    // Returns the current adminDefaults so interaction URLs are always fresh
    this.getInteractionConfig = options.getInteractionConfig || (() => ({}))
    this.hovered = false
    this.dragSession = null
    this.tapCount = 0
    this.lastHoverSpeechAt = 0
    this.goodbye = null
    this.playback = null
    this.unsubscribe = this.uiController.subscribe(({ sfxEnabled, sfxVolume }) => {
      if (!this.playback) return
      if (!sfxEnabled || !sfxVolume) {
        this._stopPlayback()
        this.uiController.hideBubble()
        this.uiController.emit()
      } else if (this.playback.audio) this.playback.audio.volume = sfxVolume
    })

    // Bind all handlers once so removeEventListener works correctly
    this._onWindowPointerDown = this._onWindowPointerDown.bind(this)
    this._onWindowPointerMove = this._onWindowPointerMove.bind(this)
    this._onWindowPointerUp = this._onWindowPointerUp.bind(this)
    this._onWindowPointerCancel = this._onWindowPointerCancel.bind(this)
    this._onContextMenu = this._onContextMenu.bind(this)
    this._onWheel = this._onWheel.bind(this)
    this._onClick = this._onClick.bind(this)
    this._onTestInteraction = this._onTestInteraction.bind(this)

    // Use capture phase to intercept events before the underlying DOM gets them
    window.addEventListener("pointerdown", this._onWindowPointerDown, { capture: true })
    window.addEventListener("pointermove", this._onWindowPointerMove, { capture: true, passive: false })
    window.addEventListener("pointerup", this._onWindowPointerUp, { capture: true })
    window.addEventListener("pointercancel", this._onWindowPointerCancel, { capture: true })
    window.addEventListener("contextmenu", this._onContextMenu, { capture: true })
    window.addEventListener("wheel", this._onWheel, { capture: true, passive: false })
    window.addEventListener("click", this._onClick, true)
    window.addEventListener("blur", this._onWindowPointerCancel)
    window.addEventListener("mascot-test-interaction", this._onTestInteraction)
  }

  destroy() {
    window.removeEventListener("pointerdown", this._onWindowPointerDown, { capture: true })
    window.removeEventListener("pointermove", this._onWindowPointerMove, { capture: true })
    window.removeEventListener("pointerup", this._onWindowPointerUp, { capture: true })
    window.removeEventListener("pointercancel", this._onWindowPointerCancel, { capture: true })
    window.removeEventListener("contextmenu", this._onContextMenu, { capture: true })
    window.removeEventListener("wheel", this._onWheel, { capture: true })
    window.removeEventListener("click", this._onClick, true)
    window.removeEventListener("blur", this._onWindowPointerCancel)
    window.removeEventListener("mascot-test-interaction", this._onTestInteraction)

    this._releasePointer()
    this.unsubscribe()
    this._stopPlayback()
    this._finishGoodbye()
    this.uiController.resetInteractions()
    this.uiController.emit()
    this.dragSession = null
  }

  _onClick(event) {
    // Preventing pointerdown alone does not suppress a link's click in browsers.
    // Never intercept keyboard clicks or the next unrelated pointer transaction.
    const up = this.consumedPointer
    this.consumedPointer = null
    if (!up || event.detail === 0 || Math.abs(event.clientX - up.x) > 1 ||
        Math.abs(event.clientY - up.y) > 1) return
    event.preventDefault()
    event.stopPropagation()
  }

  _getTapReply() {
    const replies = ["Hey!", "Need help?", "Welcome back!", "What's up?"]
    const reply = replies[this.tapCount % replies.length]
    this.tapCount += 1
    return reply
  }

  _maybeSpeakHover() {
    const now = Date.now()
    if (this.goodbye || this.playback || now - this.lastHoverSpeechAt < HOVER_SPEECH_COOLDOWN) return
    this.lastHoverSpeechAt = now
    this.uiController.speak("Need help?", { duration: 2200 })
  }

  _onWindowPointerDown(event) {
    this.consumedPointer = null
    if (event.button !== 0 || event.isPrimary === false || this.dragSession) return
    const state = this.uiController.getState()
    if (state.contextMenuOpen || this.goodbye) return

    // Precise pixel-perfect hit test against the 3D mascot mesh
    const zone = this.engine.hitTest(event.clientX, event.clientY)
    if (!zone) return

    // HIT! We intercept this event so underlying website isn't clicked.
    event.stopPropagation()
    if (event.cancelable) event.preventDefault()

    // Capture only after a mesh hit. Transparent canvas pixels remain click-through.
    this.engine.canvas?.setPointerCapture?.(event.pointerId)
    const rect = this.engine.canvas?.getBoundingClientRect()
    const origin = rect ? { x: rect.left, y: rect.top } : state.position ?? { x: 0, y: 0 }

    this.dragSession = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      dragging: false,
    }
  }

  _onWindowPointerMove(event) {
    const state = this.uiController.getState()
    if (state.contextMenuOpen) return

    this.engine.setViewportPointer(event.clientX, event.clientY)

    if (this.dragSession && this.dragSession.pointerId === event.pointerId) {
      // Intercept while dragging
      event.stopPropagation()
      if (event.cancelable) event.preventDefault()

      this._moveDrag(event)
      return
    }

    // Not dragging, just hover tracking
    const zone = this.engine.hitTest(event.clientX, event.clientY)
    const isHit = zone !== null
    if (isHit !== this.hovered) {
      this.hovered = isHit
      this.engine.setHover(isHit)
      this.uiController.setHovered(isHit)
      if (isHit) this._maybeSpeakHover()
    }
  }

  _moveDrag(event) {
    const session = this.dragSession
    const dx = event.clientX - session.startX
    const dy = event.clientY - session.startY
    if (!session.dragging) {
      const threshold = session.pointerType === "touch" ? CLICK_DISTANCE_TOUCH : CLICK_DISTANCE_MOUSE
      if (Math.hypot(dx, dy) < threshold) return
      session.dragging = true
      this.uiController.setDragging(true)
      this.hovered = false
      this.engine.setHover(false)
      this.uiController.setHovered(false)
    }
    const metrics = this.getShellMetrics()
    const x = session.originX + dx
    const y = session.originY + dy
    const next = this.uiController.clampPosition({ x, y }, metrics)
    // Discard travel beyond each edge so reversing direction moves immediately.
    if (x < metrics.minX || x > metrics.maxX) session.originX = next.x - dx
    if (y < metrics.minY || y > metrics.maxY) session.originY = next.y - dy
    this.uiController.setPosition(next)
  }

  _releasePointer() {
    const canvas = this.engine.canvas
    const session = this.dragSession
    this.dragSession = null
    if (session && canvas?.hasPointerCapture?.(session.pointerId)) {
      canvas.releasePointerCapture(session.pointerId)
    }
  }

  _onWindowPointerUp(event) {
    if (!this.dragSession || this.dragSession.pointerId !== event.pointerId) return

    event.stopPropagation()
    if (event.cancelable) event.preventDefault()

    this.consumedPointer = { x: event.clientX, y: event.clientY }
    this._moveDrag(event)
    const { dragging, pointerType } = this.dragSession
    this._releasePointer()
    this.uiController.setDragging(false)

    if (dragging) {
      this.uiController.snapToEdge(this.getShellMetrics())
      return
    }

    if (this.goodbye) return
    // Tap/click interaction
    const isTouch = pointerType === "touch"
    const zone = this.engine.hitTest(event.clientX, event.clientY)
    const isHit = zone !== null

    this.hovered = isHit
    this.engine.setHover(isHit)
    this.uiController.setHovered(isHit)

    if (!isHit) return

    if (isTouch) {
      // Touch: generic wave fallback
      this.engine.triggerReaction("wave")
      this.uiController.speak(this._getTapReply(), { duration: 2400 })
      return
    }

    // Mouse click — play the zone-specific interaction animation
    this._playZoneAnimation(zone)
  }

  _stopPlayback() {
    const current = this.playback
    if (!current) return
    this.playback = null
    clearTimeout(current.timer)
    if (current.audio) {
      current.audio.onended = current.audio.onerror = null
      current.audio.pause()
    }
    if (current.objectUrl) URL.revokeObjectURL(current.objectUrl)
    if (current.speech) {
      current.speech.onend = current.speech.onerror = null
      if (window.speechSynthesis?.speaking) window.speechSynthesis.cancel()
    }
    if (this.goodbye?.animationDone) this._finishGoodbye()
  }

  async _playAudioOrTTS(audioUrl, text) {
    this._stopPlayback()
    const { sfxEnabled, sfxVolume } = this.uiController.getState()
    if (text) this.uiController.speak(text, { duration: 2400 })
    if (!sfxEnabled || !sfxVolume) return

    const current = {}
    this.playback = current
    const finish = () => {
      if (this.playback !== current) return
      this._stopPlayback()
      this.uiController.hideBubble()
      this.uiController.emit()
    }
    const fallback = () => {
      if (this.playback !== current) return
      this._stopPlayback()
      if (text) this.uiController.speak(text, { duration: 2400 })
    }
    // Some browsers never send an end event for blocked playback.
    current.timer = setTimeout(finish, 10000)
    try {
      if (audioUrl) {
        const blob = await AssetCacheManager.getOrDownload(audioUrl, "Voice/SFX", "audio")
        if (this.playback !== current) return
        current.objectUrl = URL.createObjectURL(blob)
        const audio = new Audio(current.objectUrl)
        current.audio = audio
        audio.volume = this.uiController.getState().sfxVolume
        audio.onended = finish
        audio.onerror = fallback
        await audio.play()
      } else if (text && window.speechSynthesis && window.SpeechSynthesisUtterance) {
        const speech = new window.SpeechSynthesisUtterance(text)
        current.speech = speech
        speech.rate = 1.1
        speech.pitch = 1.2
        speech.volume = sfxVolume
        speech.onend = finish
        speech.onerror = fallback
        window.speechSynthesis.speak(speech)
      } else {
        this._stopPlayback()
      }
      if (text && this.playback === current) this.uiController.speak(text, { duration: 0 })
    } catch {
      fallback()
    }
  }

  /**
   * Tests an interaction from the Admin UI directly
   */
  _onTestInteraction(e) {
    if (this.goodbye) return
    e.preventDefault()
    const { animation, audio, text } = e.detail || {}
    if (animation) {
      window.dispatchEvent(new CustomEvent("mascot-play-vrma", { detail: { url: animation } }))
    }
    this._playAudioOrTTS(audio, text)
  }

  /**
   * Plays the welcome interaction when the mascot first appears
   */
  playWelcome() {
    this._playZoneAnimation("welcome")
  }

  /**
   * Looks up the admin-configured interaction config for a hit zone and plays it.
   */
  _playZoneAnimation(zone) {
    const config = this.getInteractionConfig()
    
    // Default legacy mapping if JSON is not populated yet
    const legacySpeechMap = {
      head:   "Hey! That tickles!",
      chest:  "Wah!",
      belly:  "Stop it~",
      crotch: "H-HOW DARE YOU!",
      legs:   "Woah!",
      welcome: "Hello! Need any help?",
      hide: "Goodbye! See you soon!",
    }

    const data = readInteractions(config.interaction_config)[zone]
    const url = data?.animation ?? config[`interaction_${zone}`]
    const audio = data?.audio
    const text = data?.text || legacySpeechMap[zone] || this._getTapReply()

    this._playAudioOrTTS(audio, text)

    if (url) {
      window.dispatchEvent(new CustomEvent("mascot-play-vrma", { detail: { url } }))
    } else {
      this.engine.triggerReaction("wave")
    }
  }

  sayGoodbye(finish, permanent = false) {
    if (this.goodbye) {
      // A permanent disable from Settings can supersede a shortcut hide.
      if (permanent) this.goodbye.finish = finish
      return
    }
    this.goodbye = { finish, animationDone: false }
    this.goodbye.timer = setTimeout(() => {
      this.goodbye.animationDone = true
      if (!this.playback) this._finishGoodbye()
    }, GOODBYE_ANIM_DURATION)
    this._playZoneAnimation("hide")
  }

  _finishGoodbye() {
    if (!this.goodbye) return
    clearTimeout(this.goodbye.timer)
    const { finish } = this.goodbye
    this.goodbye = null
    finish()
  }

  _onWindowPointerCancel(event) {
    this.consumedPointer = null
    if (event.type === "blur" || this.dragSession?.pointerId === event.pointerId) {
      if (this.dragSession?.dragging) this.uiController.snapToEdge(this.getShellMetrics())
      this._releasePointer()
      this.uiController.setDragging(false)
    }
    this.hovered = false
    this.engine.clearPointer()
    this.engine.setHover(false)
    this.uiController.setHovered(false)
  }

  _onContextMenu(event) {
    if (this.uiController.getState().contextMenuOpen || this.dragSession || this.goodbye) return
    if (!this.engine.hitTest(event.clientX, event.clientY)) return
    event.preventDefault()
    event.stopPropagation()
    this.hovered = false
    this.engine.setHover(false)
    this.uiController.setHovered(false)
    this.uiController.openContextMenu(event.clientX, event.clientY, this.getShellMetrics())
  }

  _onWheel(event) {
    if (event.ctrlKey || this.dragSession || !event.deltaY || this.uiController.getState().contextMenuOpen) return
    if (!this.engine.hitTest(event.clientX, event.clientY)) return
    event.preventDefault()
    event.stopPropagation()
    const delta = event.deltaY > 0 ? -0.05 : 0.05
    this.uiController.adjustMascotScale(delta)
  }
}

export default InteractionController
