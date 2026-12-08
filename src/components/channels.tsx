import { BellIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, SendIcon, Trash2Icon, WebhookIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { EVENT_LABEL, EventsPicker, FieldBlock } from "@/components/editors"
import { Callout, EmptyState, Pill, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ACTIONABLE_EVENTS, deleteChannel, saveChannel, setChannelEnabled } from "@/lib/actions"
import { confirm, useDb } from "@/lib/store"
import type { ID, NotificationChannel } from "@/lib/types"

const KIND_LABEL = { slack_dm: "Slack DM", discord_dm: "Discord DM", webhook: "Webhook" } as const

function summarize(events: string[]) {
  if (events.includes("*")) return "All events"
  if (events.length === ACTIONABLE_EVENTS.length && ACTIONABLE_EVENTS.every((e) => events.includes(e))) return "Actionable events"
  if (events.length <= 2) return events.map((e) => EVENT_LABEL[e] ?? e).join(", ")
  return `${events.length} events`
}

function ChannelDialog({
  open,
  onOpenChange,
  channel,
  ownerKind,
  ownerId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  channel: NotificationChannel | null
  ownerKind: "user" | "workspace"
  ownerId: ID
}) {
  const [kind, setKind] = React.useState<NotificationChannel["kind"]>("webhook")
  const [label, setLabel] = React.useState("")
  const [url, setUrl] = React.useState("")
  const [events, setEvents] = React.useState<string[]>(["*"])
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    const k = channel?.kind ?? (ownerKind === "user" ? "slack_dm" : "webhook")
    setKind(k)
    setLabel(channel?.label ?? (k === "webhook" ? "" : KIND_LABEL[k]))
    setUrl(channel?.url ?? "https://")
    setEvents(channel?.events ?? (k === "webhook" ? ["*"] : [...ACTIONABLE_EVENTS]))
    setError(null)
  }, [open, channel, ownerKind])

  const changeKind = (k: NotificationChannel["kind"]) => {
    setKind(k)
    if (!channel) {
      setEvents(k === "webhook" ? ["*"] : [...ACTIONABLE_EVENTS])
      setLabel(k === "webhook" ? "" : KIND_LABEL[k])
    }
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveChannel({
      id: channel?.id ?? null,
      ownerKind,
      ownerId,
      kind,
      integrationId: channel?.integrationId ?? null,
      label,
      url,
      events,
      enabled: channel?.enabled ?? true,
    })
    if (!r.ok) return setError(r.error)
    toast.success(channel ? "Channel updated" : "Channel added")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{channel ? "Edit notification channel" : "Add notification channel"}</DialogTitle>
          <DialogDescription>Notifications contain only the event type, workspace, session title and a Console link — never agent output.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock
                label="Type"
                htmlFor="ch-kind"
                hint={ownerKind === "workspace" ? "Workspaces deliver to webhooks. DMs are personal channels." : undefined}
              >
                <Select value={kind} onValueChange={(v) => changeKind(v as NotificationChannel["kind"])} disabled={!!channel || ownerKind === "workspace"}>
                  <SelectTrigger id="ch-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ownerKind === "user" && <SelectItem value="slack_dm">Slack DM</SelectItem>}
                    {ownerKind === "user" && <SelectItem value="discord_dm">Discord DM</SelectItem>}
                    <SelectItem value="webhook">Webhook</SelectItem>
                  </SelectContent>
                </Select>
              </FieldBlock>
              <FieldBlock label="Label" htmlFor="ch-label">
                <Input id="ch-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ops-pager" required />
              </FieldBlock>
            </div>
            {kind === "webhook" ? (
              <FieldBlock label="Webhook URL" htmlFor="ch-url" hint="hortus sends a JSON POST. Redirects are not followed.">
                <Input
                  id="ch-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://hooks.example.com/hortus"
                  className="font-mono text-[0.8125rem]"
                />
              </FieldBlock>
            ) : (
              <Callout>Messages are sent to the {kind === "slack_dm" ? "Slack" : "Discord"} account a System Admin mapped to your user.</Callout>
            )}
            <FieldBlock label="Events">
              <EventsPicker value={events} onChange={setEvents} />
            </FieldBlock>
            {error && (
              <Callout tone="rose" title="Could not save">
                {error}
              </Callout>
            )}
          </div>
          <DialogFooter className="border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={events.length === 0}>
              {channel ? "Save changes" : "Add channel"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ChannelsManager({
  ownerKind,
  ownerId,
  canEdit = true,
  title,
  description,
}: {
  ownerKind: "user" | "workspace"
  ownerId: ID
  canEdit?: boolean
  title: string
  description: React.ReactNode
}) {
  const db = useDb()
  const [dlg, setDlg] = React.useState<{ open: boolean; channel: NotificationChannel | null }>({ open: false, channel: null })
  const items = db.notificationChannels.filter((c) => c.ownerKind === ownerKind && c.ownerId === ownerId)

  const remove = async (c: NotificationChannel) => {
    if (
      await confirm({
        title: `Remove “${c.label}”?`,
        description: "Notifications will no longer be delivered to this channel.",
        confirmText: "Remove channel",
        destructive: true,
      })
    ) {
      deleteChannel(c.id)
      toast.success("Channel removed")
    }
  }

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{description}</p>
        </div>
        {canEdit && (
          <Button variant="outline" onClick={() => setDlg({ open: true, channel: null })}>
            <PlusIcon /> Add channel
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <EmptyState icon={<BellIcon />} title="No external channels" description="Notifications still appear in your Console inbox." />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                {c.kind === "webhook" ? <WebhookIcon className="size-4" /> : <SendIcon className="size-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium">{c.label}</span>
                  <Pill>{KIND_LABEL[c.kind]}</Pill>
                  {!c.enabled && <Pill tone="amber">Muted</Pill>}
                </div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {summarize(c.events)}
                  {c.kind === "webhook" && (
                    <>
                      {" · "}
                      <span className="font-mono">{c.url}</span>
                    </>
                  )}
                </p>
              </div>
              <Switch checked={c.enabled} disabled={!canEdit} onCheckedChange={(v) => setChannelEnabled(c.id, v)} aria-label={`Deliver to ${c.label}`} />
              {canEdit && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${c.label}`}>
                      <MoreHorizontalIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setDlg({ open: true, channel: c })}>
                      <PencilIcon /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => toastResult({ ok: true, value: undefined }, `Test notification sent to ${c.label}`)}>
                      <SendIcon /> Send test
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => void remove(c)}>
                      <Trash2Icon /> Remove
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      )}
      <ChannelDialog open={dlg.open} onOpenChange={(o) => setDlg((s) => ({ ...s, open: o }))} channel={dlg.channel} ownerKind={ownerKind} ownerId={ownerId} />
    </section>
  )
}
