import { useSyncExternalStore } from "react"
import { createInstallController } from "@/lib/pwaInstall"

// Capture installation events once, before React mounts or the sidebar opens.
const controller = createInstallController(window)
if (import.meta.hot) import.meta.hot.dispose(() => controller.destroy())

export function usePWAInstall() {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  return { ...state, install: controller.install, dismiss: controller.dismiss }
}
