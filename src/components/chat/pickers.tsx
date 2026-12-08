import { ChevronDownIcon, KeyRoundIcon, MapIcon, ZapIcon } from "lucide-react"

import { ResourceChecklist } from "@/components/editors"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useDb } from "@/lib/store"
import type { ID, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

export type Entry = "plan" | "direct_execution"

const ENTRY: Record<Entry, { label: string; icon: typeof MapIcon; desc: string }> = {
  plan: { label: "Plan", icon: MapIcon, desc: "Read-only research first. Nothing changes until you approve a plan. Best for most tasks." },
  direct_execution: {
    label: "Execution",
    icon: ZapIcon,
    desc: "The agent starts changing things right away, without a plan. Team data sources are not available.",
  },
}

export function EntrySelect({ value, onChange, disabled }: { value: Entry; onChange: (v: Entry) => void; disabled?: boolean }) {
  const cur = ENTRY[value]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          disabled={disabled}
          className="rounded-full px-2.5 text-muted-foreground hover:text-foreground"
          aria-label={`Start mode: ${cur.label}`}
        >
          <cur.icon /> {cur.label} <ChevronDownIcon className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel className="text-xs text-muted-foreground">How should this session start?</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(v as Entry)}>
          {(Object.keys(ENTRY) as Entry[]).map((k) => {
            const e = ENTRY[k]
            return (
              <DropdownMenuRadioItem key={k} value={k} className="items-start gap-2.5 py-2">
                <e.icon className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{e.label}</span>
                  <span className="block text-xs text-muted-foreground">{e.desc}</span>
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ResourcePicker({
  workspace,
  credentialIds,
  mcpServerIds,
  onChange,
  disabled,
}: {
  workspace: Workspace
  credentialIds: ID[]
  mcpServerIds: ID[]
  onChange: (c: ID[], m: ID[]) => void
  disabled?: boolean
}) {
  const db = useDb()
  const creds = db.credentials.filter((c) => workspace.enabledCredentialIds.includes(c.id))
  const mcp = db.mcpServers.filter((m) => workspace.enabledMcpServerIds.includes(m.id))
  const n = credentialIds.length + mcpServerIds.length
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          disabled={disabled}
          className={cn("rounded-full px-2.5 text-muted-foreground hover:text-foreground", n > 0 && "text-foreground")}
          aria-label={`Credentials and connectors: ${n} selected`}
        >
          <KeyRoundIcon /> {n === 0 ? "No credentials" : `${n} selected`} <ChevronDownIcon className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[60svh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto">
        <p className="mb-0.5 text-sm font-medium">Give this session access to</p>
        <p className="mb-3 text-xs text-muted-foreground">
          Nothing is selected by default. When a session has access to something, its risky actions are safety-checked before they run.
        </p>
        <ResourceChecklist
          credentials={creds}
          mcpServers={mcp}
          credentialIds={credentialIds}
          mcpServerIds={mcpServerIds}
          onChange={onChange}
          emptyHint="No credentials or connectors are enabled on this workspace. A Workspace Admin can enable them in Workspace settings."
        />
      </PopoverContent>
    </Popover>
  )
}
