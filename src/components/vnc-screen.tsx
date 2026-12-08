import { ArrowLeftIcon, ArrowRightIcon, LockIcon, RotateCwIcon } from "lucide-react"
import * as React from "react"

import { DemoTag } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { coarsePointer } from "@/hooks/use-mobile"
import { simulateLoginVmSignIn } from "@/lib/login-vms"
import { useDb } from "@/lib/store"
import type { ID } from "@/lib/types"
import { cn } from "@/lib/utils"

type State = "connecting" | "connected" | "closed"

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}

export default function VncScreen({ id, onClosed, exitTo }: { id: ID; onClosed: () => void; exitTo: React.RefObject<HTMLElement | null> }) {
  const db = useDb()
  const vm = db.loginVms.find((x) => x.id === id)
  const typing = React.useRef<HTMLInputElement>(null)
  const [connected, setConnected] = React.useState(false)
  const [fit, setFit] = React.useState(() => window.innerWidth >= 768)
  const [address, setAddress] = React.useState(vm?.startUrl ?? "")
  const [page, setPage] = React.useState(vm?.startUrl ?? "")
  const state: State = !vm ? "closed" : connected ? "connected" : "connecting"
  const host = hostOf(page)

  React.useEffect(() => {
    if (state === "closed") onClosed()
  }, [state, onClosed])

  React.useEffect(() => {
    const timer = setTimeout(() => setConnected(true), 900)
    return () => clearTimeout(timer)
  }, [id])

  const go = () => setPage(/^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`)

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border bg-neutral-900 focus-within:ring-2 focus-within:ring-ring">
        <div
          data-vnc-screen=""
          role="application"
          aria-label="Sign-in browser screen. Press Shift+Escape to move the keyboard out of it."
          tabIndex={0}
          className={cn("flex w-full flex-col overflow-auto outline-none", fit ? "aspect-[16/10]" : "aspect-[4/5] sm:aspect-[16/10]")}
          onKeyDownCapture={(e) => {
            if (e.key !== "Escape" || !e.shiftKey) return
            e.stopPropagation()
            e.preventDefault()
            exitTo.current?.focus()
          }}
        >
          <div className={cn("flex flex-1 flex-col bg-white text-neutral-900", !fit && "min-w-[40rem]")}>
            <div className="flex items-center gap-1.5 border-b border-neutral-200 bg-neutral-100 px-2 py-1.5">
              <ArrowLeftIcon className="size-3.5 text-neutral-400" aria-hidden />
              <ArrowRightIcon className="size-3.5 text-neutral-400" aria-hidden />
              <RotateCwIcon className="size-3.5 text-neutral-500" aria-hidden />
              <form
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-2.5 py-0.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  go()
                }}
              >
                <LockIcon className="size-3 shrink-0 text-neutral-500" aria-hidden />
                <input
                  aria-label="Address in the sign-in browser"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Type an address"
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none"
                />
              </form>
            </div>
            <div className="flex flex-1 items-center justify-center p-6">
              {!host ? (
                <p className="text-sm text-neutral-500">Type the address of the sign-in page above.</p>
              ) : vm?.signedIn ? (
                <div className="text-center">
                  <p className="text-base font-semibold">{host}</p>
                  <p className="mt-1 text-sm text-neutral-600">You're signed in.</p>
                </div>
              ) : (
                <div className="w-64 space-y-3 rounded-xl border border-neutral-200 p-5 text-center shadow-sm">
                  <p className="text-base font-semibold">Sign in to {host}</p>
                  <p className="text-xs text-neutral-500">This is a stand-in page: the mockup doesn't run a real browser.</p>
                  <button
                    type="button"
                    className="w-full rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white outline-none hover:bg-neutral-700 focus-visible:ring-2 focus-visible:ring-sky-500"
                    onClick={() => simulateLoginVmSignIn(id, page)}
                  >
                    Simulate signing in
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {coarsePointer() && (
          <input
            ref={typing}
            aria-label="Type into the sign-in browser"
            className="sr-only text-base"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => (e.currentTarget.value = "")}
          />
        )}
        {state !== "connected" && (
          <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 bg-neutral-900/80 text-sm text-neutral-100">
            {state !== "closed" && <Spinner decorative className="size-4" />}
            {state === "connecting" ? "Connecting to the browser…" : "The sign-in browser has closed."}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Button type="button" variant="outline" size="sm" onClick={() => setFit(!fit)}>
          {fit ? "Actual size" : "Fit to width"}
        </Button>
        {coarsePointer() && (
          <Button type="button" variant="outline" size="sm" onClick={() => typing.current?.focus()}>
            Show keyboard
          </Button>
        )}
        {!fit && "Drag the screen to move around the page."}
        <DemoTag />
      </div>
    </div>
  )
}
