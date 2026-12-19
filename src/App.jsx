import { useEffect } from "react"
import { BrowserRouter } from "react-router-dom"
import AppRoutes from "./routes/AppRoutes"

import { SidebarProvider } from "@/context/SidebarContext"
import ScrollToTop from "./components/common/navigation/ScrollToTop"
import InstallPrompt from "./components/common/InstallPrompt"
import MascotRoot from "./mascot/MascotRoot"

const App = () => {
  useEffect(() => {
    const handler = (e) => {
      // Ctrl+D → toggle dark/light theme
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault()
        const isDark = document.documentElement.classList.contains("dark")
        const nextDark = !isDark
        document.documentElement.classList.toggle("dark", nextDark)
        localStorage.setItem("theme", nextDark ? "dark" : "light")
        // Trigger a custom event in case components rely on native events instead of context
        window.dispatchEvent(new Event("theme-changed"))
      }
    }

    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  return (
    <BrowserRouter>
      <ScrollToTop />
      <SidebarProvider>
        <AppRoutes />
        <InstallPrompt />
        <MascotRoot />
      </SidebarProvider>
    </BrowserRouter>
  )
}

export default App
