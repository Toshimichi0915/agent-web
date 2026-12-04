import * as React from "react"
import { create } from "zustand"

export type Theme = "system" | "light" | "dark"
const KEY = "hortus-theme"

function read(): Theme {
  try {
    const v = localStorage.getItem(KEY)
    return v === "light" || v === "dark" ? v : "system"
  } catch {
    return "system"
  }
}

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null
const resolve = (t: Theme): "light" | "dark" => (t === "system" ? (media?.matches ? "dark" : "light") : t)

function apply(t: Theme) {
  const dark = resolve(t) === "dark"
  const root = document.documentElement
  // Avoid animating every element when the palette flips.
  root.classList.add("[&_*]:!transition-none")
  root.classList.toggle("dark", dark)
  root.style.colorScheme = dark ? "dark" : "light"
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("[&_*]:!transition-none")))
}

const useThemeStore = create<{ theme: Theme; resolved: "light" | "dark" }>(() => {
  const theme = read()
  return { theme, resolved: resolve(theme) }
})

export function setTheme(theme: string) {
  const t: Theme = theme === "light" || theme === "dark" ? theme : "system"
  try {
    localStorage.setItem(KEY, t)
  } catch {
    // ignore
  }
  useThemeStore.setState({ theme: t, resolved: resolve(t) })
  apply(t)
}

/** Drop-in replacement for the subset of next-themes used by the app. */
export function useTheme() {
  const { theme, resolved } = useThemeStore()
  return { theme, resolvedTheme: resolved, setTheme }
}

/** Keeps the document class in sync with the stored preference and the OS setting. */
export function useThemeSync() {
  React.useEffect(() => {
    apply(useThemeStore.getState().theme)
    const on = () => {
      const { theme } = useThemeStore.getState()
      useThemeStore.setState({ resolved: resolve(theme) })
      apply(theme)
    }
    media?.addEventListener("change", on)
    return () => media?.removeEventListener("change", on)
  }, [])
}
