import { produce, type Draft } from "immer"
import type { ReactNode } from "react"
import { create } from "zustand"

import { DB_VERSION, seedDb } from "./seed"
import type { Db, ID, User, Workspace } from "./types"

const STORAGE_KEY = "hortus-console-mock"

function load(): Db {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Db
      if (parsed.version === DB_VERSION) return parsed
    }
  } catch {
    // fall through to a fresh seed
  }
  return seedDb()
}

type State = { db: Db }
export const useStore = create<State>(() => ({ db: load() }))

let persistTimer: ReturnType<typeof setTimeout> | null = null
function schedulePersist() {
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(useStore.getState().db))
    } catch {
      // storage full or unavailable — the mock keeps working in memory
    }
  }, 400)
}

export const getDb = () => useStore.getState().db

export function mutate(fn: (db: Draft<Db>) => void) {
  useStore.setState((s) => ({ db: produce(s.db, fn) }))
  schedulePersist()
}

export function resetDb() {
  localStorage.removeItem(STORAGE_KEY)
  useStore.setState({ db: seedDb() })
  schedulePersist()
}

export const useDb = () => useStore((s) => s.db)

export function useMe(): User {
  const db = useDb()
  return db.users.find((u) => u.id === db.authUserId) ?? db.users[0]
}

export function getMe(): User {
  const db = getDb()
  return db.users.find((u) => u.id === db.authUserId) ?? db.users[0]
}

export function useWorkspace(id: ID | undefined): Workspace | undefined {
  const db = useDb()
  return db.workspaces.find((w) => w.id === id)
}

// Streaming assistant text lives outside the persisted db so token-by-token
// updates do not re-render (or re-serialize) the whole app.
type StreamState = { text: Record<ID, string>; activity: Record<ID, string> }
export const useStream = create<StreamState>(() => ({ text: {}, activity: {} }))

export function setStream(sessionId: ID, text: string | null) {
  useStream.setState((s) => {
    const next = { ...s.text }
    if (text === null) delete next[sessionId]
    else next[sessionId] = text
    return { text: next }
  })
}

export function setActivity(sessionId: ID, label: string | null) {
  useStream.setState((s) => {
    const next = { ...s.activity }
    if (label === null) delete next[sessionId]
    else next[sessionId] = label
    return { activity: next }
  })
}

// Promise-based confirmation dialog (rendered once by <ConfirmHost />).
export type ConfirmOptions = {
  title: string
  description?: ReactNode
  confirmText?: string
  cancelText?: string
  destructive?: boolean
  /** Require typing this exact text before the confirm button enables. */
  requireText?: string
}
type ConfirmState = { current: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null }
export const useConfirm = create<ConfirmState>(() => ({ current: null }))

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.setState({ current: { ...options, resolve } })
  })
}
