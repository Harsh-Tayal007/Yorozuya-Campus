// Mobile browsers require persistent notifications from a service worker.
export async function showLocalNotification({ title, body, url, tag }) {
  if (window.Notification?.permission !== "granted") return false
  try {
    const reg = await navigator.serviceWorker?.getRegistration("/")
    const options = { body, tag, icon: "/pwa-192.png", badge: "/favicon-96x96.png", data: { url } }
    if (reg?.active && reg.showNotification) {
      await reg.showNotification(title, options)
    } else {
      const notification = new Notification(title, options)
      notification.onclick = () => {
        window.focus()
        const target = new URL(url, window.location.origin)
        if (target.origin === window.location.origin) window.location.assign(target.href)
      }
    }
    return true
  } catch {
    // The in-app bell remains available when the OS blocks notifications.
    return false
  }
}
