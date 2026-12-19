import assert from "node:assert/strict"
import test from "node:test"
import * as THREE from "three"
import { VRMAnimation } from "@pixiv/three-vrm-animation"
import AssetCacheManager from "./AssetCacheManager.js"
import MascotEngine from "./MascotEngine.js"
import { defaultAssetPatch, interactionAssets, readInteractions } from "./mascotConfig.js"
import InteractionController from "./InteractionController.js"
import UIController, { animationUrls, stageMetrics } from "./UIController.js"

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
    engine, uiController: ui, getShellMetrics: () => stageMetrics(1, 1280, 720),
  })
  return { ui, controller }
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
  assert.deepEqual(ui.getState().position, { x: 430, y: 150 })
  ui.ensurePosition(stageMetrics(1, 390, 844))
  const restored = new UIController()
  restored.ensurePosition(desktop)
  assert.deepEqual(restored.getState().position, { x: 430, y: 150 })
  restored.ensurePosition(stageMetrics(1.6, 1280, 500))
  assert.equal(restored.getState().stageSize, 476)
  assert.equal(restored.getState().position.x + 238, 640)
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
