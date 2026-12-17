// Pieces shared by web apps and container services: live logs, announcements and the sandbox's Start / Restart / Stop buttons.
import { CirclePlayIcon, CircleStopIcon, RotateCwIcon } from "lucide-react"
import * as React from "react"

import { CopyButton, RowButton } from "@/components/shared"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { Switch } from "@/components/ui/switch"
import { useBusy } from "@/hooks/use-busy"
import { focusOrHeir } from "@/lib/focus"
import { clockTime, fullTime } from "@/lib/format"
import type { ID, WebLogLine } from "@/lib/types"
import { cn } from "@/lib/utils"
import { MAX_LOG_LINES } from "@/lib/web"

export function Affixed({ before, after, ...input }: React.ComponentProps<"input"> & { before?: string; after?: string }) {
  return (
    <InputGroup>
      {before && <InputGroupAddon className="font-mono text-xs font-normal">{before}</InputGroupAddon>}
      <input
        data-slot="input-group-control"
        className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[0.8125rem] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        {...input}
      />
      {after && (
        <InputGroupAddon align="inline-end" className="max-w-[60%] min-w-0 font-mono text-xs font-normal">
          <span className="truncate">{after}</span>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

const logTime = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString()
    ? clockTime(iso)
    : `${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${clockTime(iso)}`

/** Live log output with an "Error output only" filter. `children` go next to the copy button. */
export function LogPanel({ name, logs, demo, children }: { name: string; logs: WebLogLine[]; demo?: React.ReactNode; children: React.ReactNode }) {
  const [errorsOnly, setErrorsOnly] = React.useState(false)
  const box = React.useRef<HTMLDivElement>(null)
  const stick = React.useRef(true)
  const lines = logs.slice(-MAX_LOG_LINES)
  const shown = errorsOnly ? lines.filter((l) => l.stream === "err") : lines
  React.useLayoutEffect(() => {
    if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight
  }, [shown.length, errorsOnly])
  return (
    <>
      <label className="flex w-fit items-center gap-2 text-[0.8125rem]">
        <Switch checked={errorsOnly} onCheckedChange={setErrorsOnly} /> Error output only
      </label>
      <div
        ref={box}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label={`Logs of ${name}`}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
        className="max-h-[55dvh] min-h-48 overflow-auto rounded-lg border bg-zinc-950 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {shown.length === 0 ? (
          <p className="text-zinc-400">{errorsOnly ? "No error output." : "Nothing yet."}</p>
        ) : (
          shown.map((l, i) => (
            <div key={i} className="flex gap-3 whitespace-pre-wrap">
              <span className="shrink-0 text-zinc-500 select-none" title={fullTime(l.at)}>
                {logTime(l.at)}
              </span>
              <span className={cn("min-w-0 break-all", l.stream === "err" && "text-rose-300")}>
                {l.stream === "err" && <span className="sr-only">Error output: </span>}
                {l.text}
              </span>
            </div>
          ))
        )}
      </div>
      <div className="flex flex-row flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">{demo}</span>
        <span className="flex flex-wrap items-center justify-end gap-2">
          <CopyButton text={shown.map((l) => `${l.at}  ${l.text}`).join("\n")} label={errorsOnly ? "Copy error output" : "Copy logs"} />
          {children}
        </span>
      </div>
    </>
  )
}

/** Text for a status region: says which items changed state since the last render. */
export function useStateChanges(states: [ID, string][]): string {
  const key = JSON.stringify(states)
  const previous = React.useRef<Map<ID, string> | null>(null)
  const [changes, setChanges] = React.useState("")
  React.useEffect(() => {
    const now = JSON.parse(key) as [ID, string][]
    const before = previous.current
    previous.current = new Map(now)
    const changed = before ? now.filter(([id, text]) => before.has(id) && before.get(id) !== text).map(([, text]) => text) : []
    if (changed.length) setChanges(changed.join(" "))
  }, [key])
  return changes
}

/** Start / Restart / Stop for a workspace's sandbox. `name` labels the buttons when several sandboxes are listed. */
export function SandboxButtons({
  status,
  name,
  canStart,
  onStart,
  onRestart,
  onStop,
}: {
  status: "starting" | "running" | "stopped"
  name?: string
  canStart: boolean
  onStart?: () => Promise<void> // left out for people who may only restart or stop it
  onRestart: () => Promise<void>
  onStop: () => Promise<void>
}) {
  const [busy, run] = useBusy()
  const wrap = React.useRef<HTMLSpanElement>(null)
  const groupId = React.useId()
  const toButton = () => {
    const el = wrap.current
    const target = el?.querySelector<HTMLElement>("button:not(:disabled)") ?? el?.closest("li, section")?.querySelector<HTMLElement>("a, h2")
    if (target) focusOrHeir(target)
  }
  React.useEffect(() => {
    if (document.activeElement === wrap.current) toButton()
  }, [status])
  const button = (verb: string, icon: React.ReactNode, onClick: () => Promise<void>, disabled?: boolean) => (
    <RowButton
      key={verb}
      variant="outline"
      size="sm"
      heir={groupId}
      aria-busy={busy}
      disabled={disabled}
      aria-label={name && `${verb} ${name}`}
      onClick={() => void run(onClick)}
    >
      {icon} {verb}
    </RowButton>
  )
  return (
    <span
      ref={wrap}
      id={groupId}
      tabIndex={-1}
      className="flex shrink-0 flex-wrap items-center gap-1.5 outline-none"
      onFocus={(e) => e.target === e.currentTarget && setTimeout(toButton)}
    >
      {status === "stopped" ? (
        onStart && button("Start", <CirclePlayIcon />, onStart, !canStart)
      ) : (
        <>
          {button("Restart", <RotateCwIcon />, onRestart, status === "starting")}
          {button("Stop", <CircleStopIcon />, onStop)}
        </>
      )}
    </span>
  )
}
