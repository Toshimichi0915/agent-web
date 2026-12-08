import { ArrowUpIcon, FileIcon, PaperclipIcon, PlusIcon, SquareIcon, UploadIcon, XIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { IconBtn, PiBadge } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { addUpload } from "@/lib/actions"
import { bytes } from "@/lib/format"
import { useDb, useMe } from "@/lib/store"
import type { ID, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

export type ComposerHandle = { focus: () => void; setText: (t: string) => void }

export const Composer = React.forwardRef<
  ComposerHandle,
  {
    workspace: Workspace
    placeholder: string
    onSubmit: (text: string, attachmentIds: ID[]) => boolean
    running?: boolean
    onStop?: () => void
    disabled?: boolean
    toolbar?: React.ReactNode
    autoFocus?: boolean
    label?: string
  }
>(function Composer({ workspace, placeholder, onSubmit, running, onStop, disabled, toolbar, autoFocus, label = "Message hortus" }, ref) {
  const db = useDb()
  const me = useMe()
  const [text, setText] = React.useState("")
  const [attached, setAttached] = React.useState<ID[]>([])
  const [dragging, setDragging] = React.useState(false)
  const area = React.useRef<HTMLTextAreaElement>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const dragDepth = React.useRef(0)

  React.useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    setText: (t: string) => {
      setText(t)
      requestAnimationFrame(() => {
        area.current?.focus()
        area.current?.setSelectionRange(t.length, t.length)
      })
    },
  }))

  React.useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "0px"
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [text])

  React.useEffect(() => {
    if (autoFocus) area.current?.focus()
  }, [autoFocus, workspace.id])

  const addFiles = (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      const r = addUpload(workspace.id, { name: f.name, type: f.type || "application/octet-stream", size: f.size }, me.id)
      if (!r.ok) toast.error(r.error)
      else {
        setAttached((a) => [...a, r.value.id])
        if (r.value.piFlagged)
          toast.warning(`${f.name} looks like it may contain instructions aimed at the agent. It is still attached, but treated as information only.`)
      }
    }
  }

  const submit = () => {
    const t = text.trim()
    if (!t || disabled || running) return
    if (onSubmit(t, attached)) {
      setText("")
      setAttached([])
    }
  }

  const uploads = db.uploads.filter((u) => attached.includes(u.id))
  const canSend = !!text.trim() && !disabled

  return (
    <div
      className={cn(
        "relative rounded-[1.4rem] border bg-background shadow-sm transition-shadow focus-within:border-foreground/25 focus-within:shadow-md dark:bg-muted/40",
        dragging && "border-brand ring-2 ring-brand/30",
        disabled && "opacity-70",
      )}
      onDragEnter={(e) => {
        if (disabled || !e.dataTransfer.types.includes("Files")) return
        e.preventDefault()
        dragDepth.current += 1
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (!disabled && e.dataTransfer.types.includes("Files")) e.preventDefault()
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        if (disabled) return
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files)
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-[1.4rem] bg-background/90 text-sm font-medium">
          <UploadIcon className="size-4" /> Drop files to attach them
        </div>
      )}
      {uploads.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3.5 pt-3" aria-label="Attachments">
          {uploads.map((u) => (
            <li key={u.id} className="flex max-w-full items-center gap-2 rounded-xl border bg-muted/50 py-1 pr-1 pl-2.5 text-xs">
              <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{u.filename}</span>
              <span className="shrink-0 text-muted-foreground">{bytes(u.sizeBytes)}</span>
              {u.piFlagged && <PiBadge />}
              <button
                type="button"
                aria-label={`Remove attachment ${u.filename}`}
                onClick={() => setAttached((a) => a.filter((x) => x !== u.id))}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area}
        aria-label={label}
        rows={1}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            addFiles(e.clipboardData.files)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
        className="block max-h-60 min-h-[3.25rem] w-full resize-none bg-transparent px-4.5 pt-3.5 pb-1 text-[0.9375rem] leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <div className="flex items-center gap-1 px-2.5 pb-2.5">
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ""
          }}
        />
        <IconBtn
          label={`Attach files (up to ${db.config.workspaces.max_upload_mb} MB each)`}
          variant="ghost"
          className="rounded-full"
          disabled={disabled}
          onClick={() => fileInput.current?.click()}
        >
          <PlusIcon className="hidden sm:block" />
          <PaperclipIcon className="sm:hidden" />
        </IconBtn>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">{toolbar}</div>
        {running ? (
          <IconBtn label="Stop (Esc)" variant="default" className="rounded-full" onClick={onStop}>
            <SquareIcon className="size-3 fill-current" />
          </IconBtn>
        ) : (
          <Button type="button" size="icon" aria-label="Send message" className="rounded-full" disabled={!canSend} onClick={submit}>
            <ArrowUpIcon />
          </Button>
        )}
      </div>
    </div>
  )
})

export function ComposerNote({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 px-2 text-center text-xs text-muted-foreground">{children}</p>
}
