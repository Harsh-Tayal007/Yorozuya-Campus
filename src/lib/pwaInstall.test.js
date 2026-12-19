import test from "node:test"
import assert from "node:assert/strict"
import { createInstallController, mobilePlatform } from "./pwaInstall.js"

function setup(t, options = {}) {
  const mode = Object.assign(new EventTarget(), { matches: Boolean(options.standalone) })
  const cache = new Map()
  const browser = Object.assign(new EventTarget(), {
    isSecureContext: true,
    navigator: { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/125 Mobile", ...options.navigator },
    matchMedia: () => mode,
    localStorage: {
      getItem: key => cache.get(key) ?? null,
      setItem: (key, value) => cache.set(key, value),
      removeItem: key => cache.delete(key),
    },
    ...options.browser,
  })
  browser.self = browser
  browser.top = browser
  const controller = createInstallController(browser)
  t.after(() => controller.destroy())
  function offer(prompt, outcome = "accepted") {
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt, userChoice: Promise.resolve({ outcome }),
    })
    browser.dispatchEvent(event)
    return event
  }
  return { browser, mode, controller, offer, cache }
}

test("captures early install events, requires a tap and consumes each offer once", async t => {
  const { controller, offer } = setup(t)
  const prompt = t.mock.fn()
  const event = offer(prompt)
  assert.equal(event.defaultPrevented, true)
  assert.equal(prompt.mock.callCount(), 0)
  assert.equal(controller.getSnapshot().native, true)
  const first = controller.install()
  assert.equal(prompt.mock.callCount(), 1)
  await Promise.all([first, controller.install()])
  assert.equal(prompt.mock.callCount(), 1)
  assert.equal(controller.getSnapshot().available, false)
})

test("a rejected install snoozes reminders and still allows a manual retry", async t => {
  const { controller, offer, browser, cache } = setup(t)
  const prompt = t.mock.fn()
  offer(prompt, "dismissed")
  await controller.install()
  assert.equal(controller.getSnapshot().canSuggest, false)
  assert.equal(controller.getSnapshot().native, false)
  await controller.install()
  assert.equal(controller.getSnapshot().manual, true)
  assert.equal(prompt.mock.callCount(), 1)
  controller.destroy()
  const next = createInstallController(browser)
  assert.equal(next.getSnapshot().canSuggest, false)
  next.destroy()
  cache.set("pwa_prompt_dismissed_at", String(Date.now() - 3 * 86400000))
  const later = createInstallController(browser)
  assert.equal(later.getSnapshot().canSuggest, true)
  later.destroy()
})

test("standalone mode and appinstalled suppress all suggestions, a fresh event allows reinstall", t => {
  const { controller, mode, browser, offer } = setup(t, { standalone: true })
  assert.equal(controller.getSnapshot().available, false)
  mode.matches = false
  mode.dispatchEvent(new Event("change"))
  assert.equal(controller.getSnapshot().canSuggest, true)
  browser.dispatchEvent(new Event("appinstalled"))
  assert.equal(controller.getSnapshot().available, false)
  offer(() => {})
  assert.equal(controller.getSnapshot().native, true)
  assert.equal(controller.getSnapshot().canSuggest, true)
})

test("iOS and desktop-mode iPads receive instructions, except installed apps", async t => {
  assert.equal(mobilePlatform({ userAgent: "Safari", platform: "MacIntel", maxTouchPoints: 5 }), "ios")
  const { controller, browser } = setup(t, { navigator: { userAgent: "iPhone Safari" } })
  assert.equal(controller.getSnapshot().platform, "ios")
  await controller.install()
  assert.equal(controller.getSnapshot().manual, true)
  browser.navigator.standalone = true
  const installed = createInstallController(browser)
  assert.equal(installed.getSnapshot().available, false)
  installed.destroy()
})

test("broken prompts and unavailable storage fall back without looping", async t => {
  const { controller, offer } = setup(t, { browser: { localStorage: null } })
  offer(() => { throw new Error("Not allowed") })
  await controller.install()
  assert.equal(controller.getSnapshot().manual, true)
  assert.equal(controller.getSnapshot().busy, false)
  controller.dismiss()
  assert.equal(controller.getSnapshot().canSuggest, false)
})

test("desktop users only get a manual native option and embedded browsers avoid reminders", t => {
  const { controller, offer } = setup(t, { navigator: { userAgent: "Desktop" } })
  assert.equal(controller.getSnapshot().available, false)
  offer(() => {})
  assert.equal(controller.getSnapshot().available, true)
  assert.equal(controller.getSnapshot().canSuggest, false)
  const embedded = setup(t, { navigator: { userAgent: "Android Instagram" } })
  assert.equal(embedded.controller.getSnapshot().canSuggest, false)
  const insecure = setup(t, { browser: { isSecureContext: false } })
  assert.equal(insecure.controller.getSnapshot().available, false)
})
