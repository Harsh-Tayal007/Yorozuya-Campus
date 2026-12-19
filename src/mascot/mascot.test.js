import assert from "node:assert/strict"
import test from "node:test"
import * as THREE from "three"
import { VRMAnimation } from "@pixiv/three-vrm-animation"
import AssetCacheManager from "./AssetCacheManager.js"
import MascotEngine from "./MascotEngine.js"
import { defaultAssetPatch, interactionAssets, readInteractions } from "./mascotConfig.js"
import InteractionController from "./InteractionController.js"
import UIController, { animationUrls, stageMetrics, STANDING_FILL, MENU_WIDTH } from "./UIController.js"

function createUI(t, preferences = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  let stored = JSON.stringify(preferences)
  globalThis.window = Object.assign(new EventTarget(), {
    innerWidth: 1280, innerHeight: 720, setTimeout, clearTimeout,
    localStorage: {
      getItem: () => stored,
      setItem: (_, value) => { stored = value },
    },
  })
  const ui = new UIController()
  t.after(() => {
    ui.destroy()
    delete globalThis.window
  })
  return ui
}

function withInteractions(t, preferences) {
  t.after(() => controller.destroy())
  const ui = createUI(t, preferences)
  const engine = {
    hitTest: x => x === 100 ? "head" : null,
    clearPointer() {}, setHover() {}, triggerReaction() {}, setViewportPointer() {},
  }
  const controller = new InteractionController({
    engine, uiController: ui, getShellMetrics: () => stageMetrics(ui.getState().mascotScale, 1280, 720),
  })
  const send = (type, clientX, clientY) => window.dispatchEvent(Object.assign(
    new Event(type, { cancelable: true }),
    { pointerId: 7, pointerType: "mouse", button: 0, clientX, clientY },
  ))
  return { ui, controller, send }
}

test("legacy defaults defer to the admin model and sequence changes survive a reload", t => {
  const ui = createUI(t, { character: "/mascot/assistant.vrm", sequenceUrls: [null, 3, " ", "one"] })
  assert.equal(ui.getState().character, null)
  assert.deepEqual(ui.getState().sequenceUrls, ["one"])
  assert.deepEqual(animationUrls("broken JSON"), [])
  assert.deepEqual(animationUrls('["idle",null,"wave"]'), ["idle", "wave"])
  const seen = []
  ui.subscribe(state => seen.push(state.sequenceUrls))
  for (const next of [["one", "two"], ["two", "one"], ["two"], []]) {
    ui.setSequenceUrls(next)
    assert.deepEqual(seen.at(-1), next)
    assert.deepEqual(new UIController().getState().sequenceUrls, next)
  }
})

test("stage fits the display, migrates old positions once and ignores mobile sizes", t => {
  const ui = createUI(t, { position: { x: -160, y: -440 } })
  const desktop = stageMetrics(1, 1280, 720)
  ui.ensurePosition(desktop)
  const centered = { x: 640 - desktop.width / 2, y: 360 - desktop.height / 2 }
  assert.deepEqual(ui.getState().position, centered)
  ui.ensurePosition(stageMetrics(1, 390, 844))
  const restored = new UIController()
  restored.ensurePosition(desktop)
  assert.deepEqual(restored.getState().position, centered)
  restored.ensurePosition(stageMetrics(1.6, 1280, 500))
  const { position, stageSize } = restored.getState()
  assert.ok(Math.abs(position.x + stageSize / 2 - 640) <= 0.5)
  assert.ok(stageSize > 500, "transparent canvas margins may extend behind the window")
})

test("full size frames the standing model from head to feet at different screen heights", () => {
  for (const [width, height] of [[1280, 500], [1536, 730], [1920, 1080], [3840, 2160]]) {
    const full = stageMetrics(1.6, width, height)
    assert.ok(full.height * STANDING_FILL >= height * 0.97)
    assert.ok(full.height * STANDING_FILL < height)
    assert.ok(full.maxY - full.minY >= height - 100)
    const feet = full.anchors.bottom + (full.height + full.bodyHeight) / 2
    assert.ok(Math.abs(feet - (height - 3)) <= 1)
    assert.ok(stageMetrics(1, width, height).bodyHeight < full.bodyHeight)
  }
})

test("all corners snap to the figure, survive a reload and follow zoom and resize", t => {
  const ui = createUI(t)
  const metrics = stageMetrics(1, 1280, 720)
  ui.ensurePosition(metrics)
  for (const x of ["left", "right"]) {
    for (const y of ["top", "bottom"]) {
      const left = x === "left", top = y === "top"
      ui.setPosition({
        x: left ? metrics.anchors.left + 5 : metrics.anchors.right - 5,
        y: top ? metrics.anchors.top + 5 : metrics.anchors.bottom - 5,
      })
      ui.snapToEdge(metrics)
      const restored = new UIController()
      assert.deepEqual(restored.getState().dock, { x, y })
      for (const size of [metrics, stageMetrics(1.6, 1540, 900), stageMetrics(0.8, 1110, 610, 0.36)]) {
        restored.ensurePosition(size)
        const pos = restored.getState().position
        assert.equal(pos.x, size.anchors[x])
        assert.equal(pos.y, size.anchors[y])
        const visibleSide = pos.x + size.width / 2 + (left ? -1 : 1) * size.bodyWidth / 2
        assert.ok(Math.abs(visibleSide - (left ? 4 : size.viewportWidth - 4)) <= 1)
        restored.openContextMenu(pos.x + size.width / 2, 700, size)
        const menu = restored.getState().contextMenuPosition
        assert.ok(left ? menu.x > visibleSide + size.bodyWidth : menu.x + MENU_WIDTH < visibleSide - size.bodyWidth)
      }
    }
  }
})

test("zooming from minimum to full height leaves the open settings panel clear", t => {
  const ui = createUI(t)
  const small = stageMetrics(0.5, 944, 560)
  ui.ensurePosition(small)
  ui.openContextMenu(920, 520, small)
  const before = ui.getState().contextMenuPosition
  const full = stageMetrics(1.6, 944, 560)
  ui.ensurePosition(full)
  assert.deepEqual(ui.getState().contextMenuPosition, before)
  assert.ok(before.x + MENU_WIDTH < full.viewportWidth - full.bodyWidth - 4)
})

test("the previous 672px bottom-right limit migrates and free dragging releases the dock", t => {
  const ui = createUI(t, { position: { x: 677, y: 117 }, stageSize: 672, mascotScale: 1.6 })
  const metrics = stageMetrics(1.6, 1280, 720)
  ui.ensurePosition(metrics)
  assert.deepEqual(ui.getState().dock, { x: "right", y: "bottom" })
  const small = stageMetrics(1, 1280, 720)
  ui.ensurePosition(small)
  const center = { x: (small.maxX + small.minX) >> 1, y: (small.maxY + small.minY) >> 1 }
  ui.setPosition(center)
  ui.snapToEdge(small)
  assert.deepEqual(ui.getState().dock, { x: null, y: null })
  assert.deepEqual(new UIController().getState().position, center)
})

test("a quick drag consumes the final pointer position, captures only a mesh hit and releases on blur", t => {
  const { ui, controller, send } = withInteractions(t, { sfxEnabled: false })
  const metrics = controller.getShellMetrics()
  ui.ensurePosition(metrics)
  let captured = null
  controller.engine.canvas = {
    getBoundingClientRect: () => ({ left: ui.state.position.x, top: ui.state.position.y }),
    setPointerCapture: id => { captured = id },
    hasPointerCapture: id => captured === id,
    releasePointerCapture: () => { captured = null },
  }
  send("pointerdown", 99, 340)
  assert.equal(captured, null)
  send("pointerdown", 100, 340)
  assert.equal(captured, 7)
  send("pointerup", 100, 340 + metrics.anchors.top - metrics.anchors.bottom)
  assert.equal(captured, null)
  assert.deepEqual(ui.getState().dock, { x: "right", y: "top" })
  assert.equal(ui.getState().bubble.visible, false)
  send("pointerdown", 100, 50)
  send("pointermove", 100, 50 + metrics.anchors.bottom - metrics.anchors.top)
  assert.equal(ui.getState().isDragging, true)
  window.dispatchEvent(new Event("blur"))
  assert.equal(ui.getState().isDragging, false)
  assert.equal(captured, null)
  assert.deepEqual(ui.getState().dock, { x: "right", y: "bottom" })
})

test("100% drag moves in both directions on each axis and does not spring back on release", t => {
  const { ui, controller, send } = withInteractions(t, { mascotScale: 1.6, sfxEnabled: false })
  const metrics = controller.getShellMetrics()
  ui.ensurePosition(metrics)
  const initial = ui.getState().position
  for (const [dx, dy] of [[-35, -25], [32, 25], [-270, 140], [32, -160]]) {
    ui.resetPosition(metrics)
    send("pointerdown", 100, 310)
    send("pointermove", 100 + dx, 310 + dy)
    const expected = { x: initial.x + dx, y: initial.y + dy }
    assert.deepEqual(ui.getState().position, expected)
    send("pointerup", 100 + dx, 310 + dy)
    assert.deepEqual(ui.getState().position, expected)
    const restored = new UIController()
    restored.ensurePosition(metrics)
    assert.deepEqual(restored.getState().position, expected)
  }
})

test("reversing direction at a corner responds immediately while still holding the mascot", t => {
  const { ui, controller, send } = withInteractions(t, { mascotScale: 1.6 })
  const metrics = controller.getShellMetrics()
  ui.ensurePosition(metrics)
  ui.setPosition({ x: metrics.anchors.left, y: metrics.anchors.top })
  // Grab near the head and keep pulling after the body reaches both limits.
  send("pointerdown", 100, 80)
  send("pointermove", 1, 719)
  assert.deepEqual(ui.getState().position, { x: metrics.minX, y: metrics.maxY })
  send("pointermove", 21, 699)
  const expected = { x: metrics.minX + 20, y: metrics.maxY - 20 }
  assert.deepEqual(ui.getState().position, expected)
  send("pointerup", 21, 699)
  assert.deepEqual(ui.getState().position, expected)
})

test("all four outer corners stay grabbable, survive resizing, and reset without changing size", t => {
  const ui = createUI(t, { mascotScale: 1.6 })
  const metrics = stageMetrics(1.6, 1280, 720)
  ui.ensurePosition(metrics)
  for (const left of [true, false]) {
    for (const top of [true, false]) {
      ui.setPosition({ x: left ? -5000 : 5000, y: top ? -5000 : 5000 }, { metrics })
      ui.snapToEdge(metrics)
      const restored = new UIController()
      for (const m of [metrics, stageMetrics(1.6, 1590, 940), stageMetrics(1, 1060, 540)]) {
        restored.ensurePosition(m)
        const { x, y } = restored.getState().position
        assert.equal(x, left ? m.minX : m.maxX)
        assert.equal(y, top ? m.minY : m.maxY)
        const cx = x + m.width / 2, cy = y + m.height / 2
        assert.ok(cx >= 20 && cx <= m.viewportWidth - 20)
        assert.ok(cy >= 49 && cy <= m.viewportHeight - 49)
      }
    }
  }
  ui.openContextMenu(1, 1, metrics)
  ui.resetPosition(metrics)
  const state = new UIController().getState()
  assert.equal(ui.getState().contextMenuOpen, false)
  assert.equal(state.mascotScale, 1.6)
  assert.deepEqual(state.position, { x: metrics.anchors.right, y: metrics.anchors.bottom })
})

test("camera framing centers an asymmetric mesh and leaves room for gestures", () => {
  const engine = new MascotEngine({})
  engine.setupScene()
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.6))
  mesh.position.set(0.11, 0.89, 0)
  engine.scene.add(mesh)
  engine.interactiveObjects.push(mesh)
  engine.frameStandingPose()
  const projected = new THREE.Box3()
  for (let i = 0; i < 4; i++) {
    const point = mesh.getVertexPosition(i, new THREE.Vector3())
    projected.expandByPoint(point.applyMatrix4(mesh.matrixWorld).project(engine.camera))
  }
  assert.ok(projected.getCenter(new THREE.Vector3()).setZ(0).length() < 1e-6)
  assert.ok(Math.abs(projected.max.y - STANDING_FILL) < 1e-6)
  assert.ok(engine.standingAspect > 0.25 && engine.standingAspect < 0.4)
  mesh.geometry.dispose()
  mesh.material.dispose()
  engine.dispose()
})

test("minimizing clears transient interactions while preserving the choice", t => {
  const ui = createUI(t)
  ui.speak("hello")
  ui.openContextMenu(1260, 705)
  ui.setMinimized(true)
  assert.equal(ui.getState().contextMenuOpen, false)
  assert.equal(ui.getState().bubble.visible, false)
  assert.equal(new UIController().getState().isMinimized, true)
  ui.setMinimized(false)
  assert.equal(new UIController().getState().isMinimized, false)
})

test("taps block underlying clicks while page clicks and keyboard activation still pass", t => {
  withInteractions(t, { sfxEnabled: false })
  const dispatch = (type, clientX, detail = 1) => window.dispatchEvent(Object.assign(
    new Event(type, { cancelable: true }),
    { pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY: 20, detail },
  ))
  assert.equal(dispatch("pointerdown", 100), false)
  assert.equal(dispatch("pointerup", 100), false)
  assert.equal(dispatch("click", 100), false)
  assert.equal(dispatch("pointerdown", 99), true)
  assert.equal(dispatch("click", 99), true)
  assert.equal(dispatch("click", 100, 0), true)
  assert.equal(dispatch("contextmenu", 100), false)
})

test("goodbye works without speech APIs and cannot complete twice", t => {
  const { controller, ui } = withInteractions(t)
  let hidden = 0
  controller.playWelcome()
  assert.equal(ui.getState().bubble.visible, true)
  controller.sayGoodbye(() => { hidden += 10 })
  controller.sayGoodbye(() => hidden++, true)
  controller.sayGoodbye(() => { hidden += 100 })
  t.mock.timers.tick(2599)
  assert.equal(hidden, 0)
  t.mock.timers.tick(1)
  assert.equal(hidden, 1)
  t.mock.timers.tick(12000)
  assert.equal(hidden, 1)
})

test("a stale speech callback cannot hide a newer bubble, mute and teardown stop playback", t => {
  const { controller, ui } = withInteractions(t)
  let utterance
  window.SpeechSynthesisUtterance = class {}
  window.speechSynthesis = {
    speak(value) { utterance = value }, cancel() {}, speaking: true,
  }
  controller.playWelcome()
  const oldEnd = utterance.onend
  controller.sayGoodbye(() => ui.setMascotVisible(false))
  oldEnd()
  assert.match(ui.getState().bubble.message, /Goodbye/)
  t.mock.timers.tick(2700)
  assert.equal(ui.getState().mascotVisible, true)
  ui.setSfxEnabled(false)
  assert.equal(ui.getState().mascotVisible, false)
  assert.equal(ui.getState().bubble.visible, false)
  controller.destroy()
  ui.setMascotVisible(true)
  t.mock.timers.tick(12000)
  assert.equal(ui.getState().mascotVisible, true)
})

test("full asset URLs stay distinct, download work is shared and object URLs get revoked", async t => {
  const first = "https://example.test/a/view?version=1"
  const second = "https://example.test/b/view?version=1"
  assert.notEqual(AssetCacheManager._getKey(first), AssetCacheManager._getKey(second))
  assert.notEqual(AssetCacheManager._getMetaKey(first), AssetCacheManager._getMetaKey(first + "0"))
  const download = t.mock.method(AssetCacheManager, "_download", async () => new Blob(["model"]))
  const revoke = t.mock.method(URL, "revokeObjectURL")
  const loader = { loadAsync: async url => { assert.match(url, /^blob:/); return "ok" } }
  const loaded = await Promise.all([1, 2].map(() => AssetCacheManager.load(first, "character", loader)))
  assert.deepEqual(loaded, ["ok", "ok"])
  assert.equal(download.mock.callCount(), 1)
  assert.equal(revoke.mock.callCount(), 2)
  await assert.rejects(AssetCacheManager.load(first, "character", {
    loadAsync: async () => { throw new Error("malformed") },
  }), /malformed/)
  assert.equal(revoke.mock.callCount(), 3)
})

test("broken, superseded and disposed animation requests cannot replace the current sequence", async () => {
  const engine = new MascotEngine({})
  const applied = []
  const slow = Promise.withResolvers()
  engine.loadAnimation = async url => {
    if (url === "bad") throw new Error("missing")
    if (url === "slow") return slow.promise
    return url
  }
  engine.animationController.loadVRMAs = animations => applied.push(animations)
  engine.animationController.playOverrideAnimation = clip => applied.push(clip)
  const previous = engine.loadSequence(["slow"])
  const oldPose = engine.playAnimationUrl("slow")
  await engine.loadSequence(["idle", "bad", "wave"])
  await engine.playAnimationUrl("new")
  slow.resolve("obsolete")
  await Promise.all([previous, oldPose])
  const pending = engine.loadSequence(["late"])
  engine.dispose()
  await pending
  assert.deepEqual(applied, [["idle", "wave"], "new"])
})

test("one-shot clips return to idle, including when the sequence arrives during playback", () => {
  const { animationController: controller } = new MascotEngine({})
  controller.attach({ scene: new THREE.Group(), humanoid: { getNormalizedBoneNode: () => null }, meta: {} })
  const pose = new VRMAnimation()
  pose.duration = 0.5
  controller.playOverrideAnimation(pose)
  assert.equal(controller.currentAction.loop, THREE.LoopOnce)
  controller.update(0.6)
  assert.equal(controller.mixer, null)
  controller.playOverrideAnimation(pose)
  const greeting = controller.currentAction
  controller.loadVRMAs([pose])
  assert.equal(controller.currentAction, greeting)
  controller.update(0.6)
  assert.equal(controller.currentAction.getClip(), controller.vrmaClips[0])
  assert.equal(controller.mixer.existingAction(greeting.getClip()), null)
  controller.dispose()
})

test("renderer cannot start during loading or after disposal", t => {
  createUI(t)
  const engine = new MascotEngine({})
  const request = t.mock.fn(() => 0)
  const cancel = t.mock.fn()
  window.requestAnimationFrame = request
  window.cancelAnimationFrame = cancel
  engine.setPaused(false)
  assert.equal(request.mock.callCount(), 0)
  engine.vrm = { scene: new THREE.Group() }
  engine.renderer = { dispose() {}, renderLists: { dispose() {} }, forceContextLoss() {} }
  engine.setPaused(false)
  engine.setPaused(false)
  assert.equal(request.mock.callCount(), 1)
  engine.dispose()
  engine.setPaused(false)
  assert.equal(cancel.mock.callCount(), 1)
  assert.equal(request.mock.callCount(), 1)
})

test("only animations enter the default sequence and the star removes an existing pose", () => {
  const defaults = { default_animations: '["idle"]' }
  assert.equal(defaultAssetPatch(defaults, { type: "audio", fileUrl: "sound" }), null)
  assert.deepEqual(defaultAssetPatch(defaults, { type: "character", fileUrl: "model" }), { default_character: "model" })
  assert.deepEqual(defaultAssetPatch(defaults, { type: "animation", fileUrl: "wave" }),
    { default_animations: '["idle","wave"]' })
  assert.deepEqual(defaultAssetPatch(defaults, { type: "animation", fileUrl: "idle" }), { default_animations: "[]" })
})

test("global and character assignments protect their assets, explicit None clears legacy animation", () => {
  const defaults = {
    interaction_config: '{"head":{"animation":"","audio":"voice"}}',
    interaction_head: "old",
    interaction_hide: "goodbye",
  }
  const characters = [{ interaction_config: '{"welcome":{"animation":"wave","audio":"hi"}}' }]
  assert.deepEqual(interactionAssets(defaults, characters), new Set(["voice", "wave", "hi", "goodbye"]))
  assert.deepEqual(readInteractions("null"), {})
  assert.deepEqual(readInteractions("broken"), {})
})
