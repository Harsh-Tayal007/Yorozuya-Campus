const DISMISSED_KEY = "pwa_prompt_dismissed_at"
const INSTALLED_KEY = "unizuya_pwa_installed"
const COOLDOWN = 3 * 24 * 60 * 60 * 1000

export function mobilePlatform({ userAgent, platform, maxTouchPoints }) {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1)) return "ios"
  if (/Android/i.test(userAgent)) return "android"
  return null
}

export function createInstallController(browser) {
  const { navigator } = browser
  const mode = browser.matchMedia("(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen), (display-mode: window-controls-overlay)")
  const platform = mobilePlatform(navigator)
  const inApp = /FBAN|FBAV|Instagram|; wv\)|Line\//i.test(navigator.userAgent)
  const supported = browser.isSecureContext && browser.top === browser.self
  const listeners = new Set()
  let event = null
  let state

  function read(key) {
    try { return browser.localStorage.getItem(key) } catch { return null }
  }

  function write(key, value) {
    try {
      if (value === null) browser.localStorage.removeItem(key)
      else browser.localStorage.setItem(key, value)
    } catch { /* Private browsing can restrict storage. Keep session state. */ }
  }

  const elapsed = Date.now() - Number(read(DISMISSED_KEY))
  let snoozed = elapsed >= 0 && elapsed < COOLDOWN
  let installed = read(INSTALLED_KEY) === "1"
  let busy = false
  let manual = false

  function refresh() {
    const available = Boolean(supported && !installed && !navigator.standalone && !mode.matches && (event || platform))
    state = {
      available, platform, inApp, busy,
      native: Boolean(event),
      manual: available && manual,
      canSuggest: available && Boolean(platform) && !inApp && !snoozed && !busy,
    }
    listeners.forEach(listener => listener())
  }

  function onPrompt(next) {
    if (!supported || mode.matches || navigator.standalone) return
    next.preventDefault()
    // A new install event also signals that a previously installed app was removed.
    installed = false
    write(INSTALLED_KEY, null)
    event = next
    refresh()
  }

  function onInstalled() {
    event = null
    busy = manual = false
    installed = true
    snoozed = false
    write(INSTALLED_KEY, "1")
    write(DISMISSED_KEY, null)
    refresh()
  }

  function dismiss() {
    snoozed = true
    manual = false
    write(DISMISSED_KEY, String(Date.now()))
    refresh()
  }

  async function install() {
    if (!state.available || busy) return
    if (!event) {
      manual = true
      refresh()
      return
    }
    const prompt = event
    // The event is single-use, even if the user declines or the browser throws.
    event = null
    busy = true
    manual = false
    refresh()
    try {
      const result = await prompt.prompt()
      const choice = await (prompt.userChoice ?? result)
      if (installed) return
      busy = false
      if (choice?.outcome === "accepted") onInstalled()
      else dismiss()
    } catch {
      busy = false
      manual = true
      refresh()
    }
  }

  browser.addEventListener("beforeinstallprompt", onPrompt)
  browser.addEventListener("appinstalled", onInstalled)
  if (mode.addEventListener) mode.addEventListener("change", refresh)
  else mode.addListener(refresh)
  refresh()

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => state,
    install,
    dismiss,
    destroy() {
      browser.removeEventListener("beforeinstallprompt", onPrompt)
      browser.removeEventListener("appinstalled", onInstalled)
      if (mode.removeEventListener) mode.removeEventListener("change", refresh)
      else mode.removeListener(refresh)
      listeners.clear()
    },
  }
}
