import {
  CheckIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileIcon,
  FileTextIcon,
  FolderGit2Icon,
  FolderIcon,
  GitBranchIcon,
  GitCompareIcon,
  HardDriveIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { Callout, CopyButton, EmptyState, IconBtn, PageHeader, PiBadge, Pill, RowMenu, toastResult, type Tone } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useBusy } from "@/hooks/use-busy"
import { addUpload, clearCache, containsGit, deletePath, deleteUpload, editWorkspaceFile, nodeSize } from "@/lib/actions"
import { bytes, fullTime, mb, plural, relTime } from "@/lib/format"
import { isMember, userName } from "@/lib/perms"
import { workspaceFileUrl } from "@/lib/skills"
import { diskUsedMb, sshHomesTotal } from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { FsNode, GitRepo, Upload, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { WorkspaceUnavailable } from "@/pages/workspace"

const LARGE_FILE_BYTES = 1024 * 1024

const pageUrl = (w: Workspace, path: string, tab?: Tab) => `${workspaceFileUrl(w.id, path)}${tab ? `?tab=${tab}` : ""}`

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const downloadNode = (node: FsNode) => download(node.name, node.content ?? `(${node.name}: simulated file content)`)

function resolve(root: FsNode, path: string): FsNode | null {
  let cur = root
  for (const part of path ? path.split("/") : []) {
    const next = cur.children?.find((c) => c.name === part)
    if (!next) return null
    cur = next
  }
  return cur
}

function Busy({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-1.5 text-muted-foreground", className)}>
      <Spinner decorative className="size-3.5" /> {children}
    </span>
  )
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-center rounded-xl border py-14 text-sm">{children}</div>
}

function Problem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="alert">
      <Callout tone="rose" title={title}>
        {children}
      </Callout>
    </div>
  )
}

const BUCKETS = [
  { key: "workspace", label: "Project files", hint: "Everything in this workspace", color: "bg-sky-600 dark:bg-sky-500" },
  { key: "cache", label: "Caches", hint: "Downloaded packages and build output", color: "bg-violet-600 dark:bg-violet-500" },
  { key: "uploads", label: "Uploads", hint: "Files people attached", color: "bg-emerald-600 dark:bg-emerald-500" },
  { key: "shell", label: "SSH home folders", hint: "Members' private home folders (~)", color: "bg-amber-600 dark:bg-amber-500" },
  { key: "services", label: "Services", hint: "Volumes and images of container services", color: "bg-rose-600 dark:bg-rose-500" },
] as const

export function DiskMeter({ workspace: w }: { workspace: Workspace }) {
  const [busy, run] = useBusy()
  const [error, setError] = React.useState<string | null>(null)
  const usage = { ...w.usageMb, shell: sshHomesTotal(w) }
  const used = diskUsedMb(w)
  const percent = Math.floor((used / w.quotaMb) * 100)
  const level = percent >= 100 ? "over" : percent >= 85 ? "warn" : "ok"

  const clear = async () => {
    const confirmed = await confirm({
      title: "Clear caches?",
      description: `Frees ${mb(usage.cache)} of package and build caches (npm, pip, cargo, Go modules). Idle sessions and SSH sandboxes on this workspace restart the next time they are used, and the first build afterwards is slower. Your files are not touched.`,
      confirmText: "Clear caches",
    })
    if (!confirmed) return
    await run(async () => {
      setError(null)
      await new Promise((resolve) => setTimeout(resolve, 600))
      const r = clearCache(w.id)
      if (r.ok) toast.success("Cache cleared")
      else setError(r.error)
    })
  }

  return (
    <section aria-labelledby={`disk-usage-${w.id}`} className={cn("rounded-xl border bg-card p-4", level !== "ok" && "border-amber-600/40")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <HardDriveIcon className="size-4 text-muted-foreground" aria-hidden />
          <h2 id={`disk-usage-${w.id}`} className="font-medium">
            Disk usage
          </h2>
          <span
            className={cn(
              "tabular-nums",
              level === "over"
                ? "font-medium text-rose-700 dark:text-rose-400"
                : level === "warn"
                  ? "font-medium text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground",
            )}
          >
            {mb(used)} of {mb(w.quotaMb)} ({percent}%)
          </span>
          {level !== "ok" && <Pill tone={level === "over" ? "rose" : "amber"}>{level === "over" ? "Over quota" : "Almost full"}</Pill>}
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void clear()}>
          {busy ? <Busy className="text-inherit">Clearing…</Busy> : "Clear caches"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-right text-[0.8125rem] text-destructive">
          {error}
        </p>
      )}
      <div
        className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`Disk usage ${percent}% of quota: ${BUCKETS.map((b) => `${b.label} ${mb(usage[b.key])}`).join(", ")}`}
      >
        {BUCKETS.map((b) => (
          <span
            key={b.key}
            className={cn("h-full border-r border-background last:border-r-0", b.color)}
            style={{ width: `${Math.min(100, (usage[b.key] / w.quotaMb) * 100)}%` }}
          />
        ))}
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[0.8125rem] sm:grid-cols-2">
        {BUCKETS.map((b) => (
          <div key={b.key} className="flex flex-wrap items-center gap-x-2">
            <span className={cn("size-2.5 shrink-0 rounded-sm", b.color)} aria-hidden />
            <dt>{b.label}</dt>
            <dd className="ml-auto text-muted-foreground tabular-nums sm:ml-0">{mb(usage[b.key])}</dd>
            <dd className="hidden w-full pl-4.5 text-xs text-muted-foreground sm:block">{b.hint}</dd>
          </div>
        ))}
      </dl>
      <div role="status">
        {level !== "ok" && (
          <p className="mt-3 text-[0.8125rem] text-amber-800 dark:text-amber-300">
            {level === "over"
              ? "This workspace is over its quota. New turns and SSH connections are refused, and web apps and services stay stopped, until you free up space."
              : "This workspace is at 85% or more of its quota. Sessions fail when it fills up."}{" "}
            Delete files or uploads, clear caches, or reset{" "}
            <Link to={`/settings/workspace/${w.id}/ssh`} className="underline underline-offset-2">
              SSH home folders
            </Link>
            {w.usageMb.services > 0 && (
              <>
                , or remove unused{" "}
                <Link to={`/w/${w.id}/services`} className="underline underline-offset-2">
                  service images and volumes
                </Link>
              </>
            )}
            .
          </p>
        )}
      </div>
    </section>
  )
}

function Crumbs({ w, path }: { w: Workspace; path: string }) {
  const parts = path ? path.split("/") : []
  const crumbs = [{ label: "Files", path: "" }, ...parts.map((label, i) => ({ label, path: parts.slice(0, i + 1).join("/") }))]
  return (
    <nav aria-label="Path" className="mb-3 flex flex-wrap items-center gap-0.5 font-mono text-[0.8125rem]">
      {crumbs.map((c, i) => (
        <React.Fragment key={c.path}>
          {i > 0 && <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />}
          {i === crumbs.length - 1 ? (
            <span aria-current="page" className="px-1 py-0.5 font-medium">
              {c.label}
            </span>
          ) : (
            <Link
              to={pageUrl(w, c.path)}
              className="rounded px-1 py-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {c.label}
            </Link>
          )}
        </React.Fragment>
      ))}
    </nav>
  )
}

const NOUN: Record<FsNode["type"], string> = { dir: "folder", file: "file", symlink: "link", other: "item" }
const NOT_OPENABLE: Partial<Record<FsNode["type"], { label: string; why: string }>> = {
  symlink: { label: "Link", why: "A link to another location. Links can't be opened here, but you can delete them." },
  other: { label: "Special file", why: "Not a regular file or folder, so it can't be opened here. You can delete it." },
}

function NotFound({ w, path }: { w: Workspace; path: string }) {
  return (
    <div role="alert">
      <EmptyState
        icon={<FileIcon />}
        title="File was not found."
        description="It may have been deleted or moved by a session."
        action={
          path ? (
            <Button asChild variant="outline">
              <Link to={pageUrl(w, "")}>Back to all files</Link>
            </Button>
          ) : undefined
        }
      />
    </div>
  )
}

function FileView({ w, path, node, onDelete }: { w: Workspace; path: string; node: FsNode; onDelete: () => void }) {
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState("")
  const kind = node.binary ? "binary" : node.content === undefined && nodeSize(node) > LARGE_FILE_BYTES ? "large" : "text"
  const text = node.content ?? ""
  const dirty = editing && draft !== text

  const cancel = async () => {
    if (
      dirty &&
      !(await confirm({
        title: `Discard unsaved changes to ${node.name}?`,
        description: "Your edits haven't been saved yet.",
        confirmText: "Discard changes",
        destructive: true,
      }))
    )
      return
    setEditing(false)
  }
  const save = () => {
    if (toastResult(editWorkspaceFile(w.id, path, draft), `Saved ${node.name}`)) setEditing(false)
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <FileTextIcon className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 truncate font-mono text-sm font-medium">{node.name}</h2>
        {dirty && <Pill tone="amber">Unsaved changes</Pill>}
        <div className="ml-auto flex items-center gap-1">
          {editing ? (
            <>
              <Button variant="outline" size="sm" onClick={() => void cancel()}>
                <XIcon /> Cancel
              </Button>
              <Button size="sm" disabled={!dirty} onClick={save}>
                <CheckIcon /> Save file
              </Button>
            </>
          ) : (
            <>
              {kind === "text" && <CopyButton text={text} label="Copy file contents" />}
              {kind === "text" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDraft(text)
                    setEditing(true)
                  }}
                >
                  <PencilIcon /> Edit
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => downloadNode(node)}>
                <DownloadIcon /> Download
              </Button>
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={onDelete}>
                <Trash2Icon /> Delete
              </Button>
            </>
          )}
        </div>
      </div>
      {editing ? (
        <div className="p-3">
          <Textarea
            aria-label={`Edit ${node.name}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={18}
            className="font-mono text-xs leading-relaxed"
            spellCheck={false}
            autoFocus
          />
        </div>
      ) : kind === "text" && text ? (
        <pre
          tabIndex={0}
          aria-label={`Contents of ${node.name}`}
          className="max-h-[65svh] overflow-auto p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {text}
        </pre>
      ) : (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          {kind === "text"
            ? "This file is empty."
            : kind === "large"
              ? "This file is too large to show here. Download it to view."
              : "This file isn't text, so it can't be shown here. Download it to view."}
        </p>
      )}
    </div>
  )
}

function Browse({ w, path }: { w: Workspace; path: string }) {
  const navigate = useNavigate()
  const node = resolve(w.files, path)

  const remove = async (target: string, entry: FsNode) => {
    const targetName = target.split("/").pop()!
    const git = containsGit(entry)
    const confirmed = await confirm({
      title: `Delete ${NOUN[entry.type]} “${targetName}”?`,
      description: (
        <>
          <p>
            <span className="font-mono wrap-anywhere text-foreground">{target}</span> {entry.type === "dir" && "and everything in it "}will be permanently
            deleted from the workspace. This cannot be undone.
          </p>
          {git && (
            <p className="rounded-lg border border-rose-600/30 bg-rose-500/10 px-3 py-2 text-rose-900 dark:text-rose-200">
              <strong>This folder contains a Git repository (.git).</strong> Commits, branches and stashes that were not pushed will be lost for good.
            </p>
          )}
        </>
      ),
      confirmText: "Delete",
      destructive: true,
      requireText: git ? targetName : undefined,
    })
    if (!confirmed) return
    if (toastResult(deletePath(w.id, target), `Deleted ${targetName}`) && (target === path || path.startsWith(`${target}/`)))
      navigate(pageUrl(w, target.split("/").slice(0, -1).join("/")))
  }

  if (!node) return <NotFound w={w} path={path} />
  const blockedHere = NOT_OPENABLE[node.type]
  if (blockedHere)
    return (
      <EmptyState
        icon={<FileIcon />}
        title={blockedHere.why}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => void remove(path, node)}>
              <Trash2Icon /> Delete
            </Button>
            <Button asChild variant="outline">
              <Link to={pageUrl(w, path.split("/").slice(0, -1).join("/"))}>Back to the folder</Link>
            </Button>
          </div>
        }
      />
    )
  if (node.type === "file") return <FileView key={path} w={w} path={path} node={node} onDelete={() => void remove(path, node)} />

  const name = path.split("/").pop()!
  const entries = (node.children ?? [])
    .filter((c) => c.name !== ".git")
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
  return (
    <>
      {node.hasGit && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-[0.8125rem]">
          <FolderGit2Icon className="size-4 text-muted-foreground" aria-hidden />
          <span>This folder is a Git repository.</span>
          <Button asChild variant="link" size="sm" className="h-auto p-0">
            <Link to={pageUrl(w, path, "changes")}>View uncommitted changes</Link>
          </Button>
        </div>
      )}
      {entries.length === 0 ? (
        <EmptyState
          icon={<FolderIcon />}
          title="This folder is empty"
          description={path ? undefined : "Files the agent creates in this workspace will appear here."}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table aria-label={`Contents of ${name || "the workspace"}`}>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="hidden w-28 text-right sm:table-cell">Size</TableHead>
                <TableHead className="hidden w-36 sm:table-cell">Modified</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => {
                const entryPath = path ? `${path}/${e.name}` : e.name
                const blocked = NOT_OPENABLE[e.type]
                const Icon = e.type !== "dir" ? FileIcon : e.hasGit ? FolderGit2Icon : FolderIcon
                const label = (
                  <>
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-mono text-[0.8125rem]">{e.name}</span>
                  </>
                )
                return (
                  <TableRow key={e.name}>
                    <TableCell className="max-w-0">
                      <div className="flex items-center gap-2">
                        {blocked ? (
                          <span className="flex min-w-0 items-center gap-2">{label}</span>
                        ) : (
                          <Link
                            to={pageUrl(w, entryPath)}
                            className="flex min-w-0 items-center gap-2 rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {label}
                          </Link>
                        )}
                        {blocked && (
                          <Pill title={blocked.why} focusable>
                            {blocked.label}
                          </Pill>
                        )}
                        {e.hasGit && <Pill icon={<GitBranchIcon />}>git repo</Pill>}
                      </div>
                      <p className="mt-0.5 pl-6 text-xs text-muted-foreground sm:hidden">
                        {e.type === "file" && `${bytes(nodeSize(e))} · `}
                        {relTime(e.modified)}
                      </p>
                    </TableCell>
                    <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">
                      {e.type === "file" ? bytes(nodeSize(e)) : "—"}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell" title={fullTime(e.modified)}>
                      {e.modified ? relTime(e.modified) : "—"}
                    </TableCell>
                    <TableCell>
                      <RowMenu label={`Actions for ${e.name}`}>
                        {e.type === "file" && (
                          <DropdownMenuItem onSelect={() => downloadNode(e)}>
                            <DownloadIcon /> Download
                          </DropdownMenuItem>
                        )}
                        {e.hasGit && (
                          <DropdownMenuItem asChild>
                            <Link to={pageUrl(w, entryPath, "changes")}>
                              <GitCompareIcon /> View changes
                            </Link>
                          </DropdownMenuItem>
                        )}
                        {(e.type === "file" || e.hasGit) && <DropdownMenuSeparator />}
                        <DropdownMenuItem variant="destructive" onSelect={() => void remove(entryPath, e)}>
                          <Trash2Icon /> Delete
                        </DropdownMenuItem>
                      </RowMenu>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Git's own folder (.git) is hidden and can't be opened or deleted here. Files are downloaded one at a time.
      </p>
    </>
  )
}

type Change = { code: string; path: string; diff: string }

function changesOf(repo: GitRepo): Change[] {
  return repo.changes.map((c) => ({ code: c.status === "??" ? "??" : c.staged ? `${c.status} ` : ` ${c.status}`, path: c.path, diff: c.diff }))
}

function changeKind(code: string): { label: string; tone: Tone } {
  if (code === "??") return { label: "New file", tone: "neutral" }
  if (code.includes("U") || code === "AA" || code === "DD") return { label: "Conflict", tone: "rose" }
  if (code.includes("D")) return { label: "Deleted", tone: "rose" }
  if (code.includes("R")) return { label: "Renamed", tone: "sky" }
  if (code.includes("A")) return { label: "Added", tone: "emerald" }
  return { label: "Modified", tone: "amber" }
}

function diffLines(text: string): { line: string; className: string }[] {
  let header = true
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      const file = line.startsWith("diff --git ")
      const hunk = line.startsWith("@@")
      if (file || hunk) header = file
      const className = file
        ? "mt-2 border-t pt-2 font-semibold first:mt-0 first:border-t-0 first:pt-0"
        : header
          ? "text-muted-foreground"
          : hunk
            ? "bg-sky-500/10 text-sky-800 dark:text-sky-300"
            : line.startsWith("+")
              ? "bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
              : line.startsWith("-")
                ? "bg-rose-500/12 text-rose-900 dark:text-rose-200"
                : ""
      return { line, className }
    })
}

function Diff({ text }: { text: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label="Diff"
      className="max-h-[55svh] overflow-auto py-2 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {diffLines(text).map(({ line, className }, i) => (
        <div key={i} className={cn("px-3 whitespace-pre", className)}>
          {line || " "}
        </div>
      ))}
    </pre>
  )
}

function Changes({ w, path }: { w: Workspace; path: string }) {
  const db = useDb()
  const node = resolve(w.files, path)
  const isRepo = node?.type === "dir" && !!node.hasGit
  const repo = isRepo ? w.repos.find((r) => r.path === path) : undefined
  const [loading, setLoading] = React.useState(true)
  const [checks, setChecks] = React.useState(0)

  React.useEffect(() => {
    if (!isRepo) return
    setLoading(true)
    const t = setTimeout(() => setLoading(false), 700)
    return () => clearTimeout(t)
  }, [isRepo, w.id, path, checks])

  if (!node) return <NotFound w={w} path={path} />
  if (!isRepo)
    return (
      <EmptyState
        icon={<GitCompareIcon />}
        title={node.type === "dir" ? "This folder isn't a Git repository" : "This is a file, not a Git repository"}
        description="Open a folder marked “git repo” on the Browse tab, then choose Changes to review what the agent changed there."
        action={
          <Button asChild variant="outline">
            <Link to={pageUrl(w, path)}>Back to Browse</Link>
          </Button>
        }
      />
    )

  const lowDisk = db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb
  const changes = repo ? changesOf(repo) : []
  const diff = changes
    .filter((c) => c.code !== "??")
    .map((c) => c.diff.replace(/\n$/, ""))
    .join("\n")
  return (
    <>
      <div className="mb-3 flex min-h-7 flex-wrap items-center gap-2">
        {!loading && repo && <Pill icon={<GitBranchIcon />}>{repo.branch}</Pill>}
        {!loading && repo && (repo.ahead > 0 || repo.behind > 0) && (
          <span className="text-xs text-muted-foreground">
            {[repo.ahead > 0 && `${plural(repo.ahead, "commit")} not pushed yet`, repo.behind > 0 && `${plural(repo.behind, "commit")} behind the remote`]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <Button variant="ghost" size="sm" className="ml-auto" disabled={loading} onClick={() => setChecks((n) => n + 1)}>
          <RefreshCwIcon className={cn(loading && "animate-spin motion-reduce:animate-none")} aria-hidden /> {loading ? "Checking…" : "Refresh"}
        </Button>
      </div>
      {lowDisk ? (
        <Problem title="Changes can't be shown right now">The hortus server is low on disk space. Ask a System Admin to free some up.</Problem>
      ) : !repo ? (
        <Problem title="Git couldn't read this repository">
          <pre className="font-mono text-xs whitespace-pre-wrap">fatal: not a git repository (or any of the parent directories): .git</pre>
        </Problem>
      ) : loading ? (
        <Panel>
          <Busy>Checking for changes…</Busy>
        </Panel>
      ) : changes.length === 0 ? (
        <EmptyState icon={<GitCompareIcon />} title="No uncommitted changes" description={`Everything on ${repo.branch} has been committed.`} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <ul className="h-fit divide-y overflow-hidden rounded-xl border bg-card" aria-label="Changed files">
            {changes.map((c) => (
              <li key={c.path} className="flex items-center gap-2 px-3 py-2 text-[0.8125rem]">
                <span className="min-w-0 flex-1 font-mono wrap-anywhere">{c.path}</span>
                {c.code !== "??" && c.code[0] !== " " && <span className="text-[0.6875rem] text-muted-foreground">Ready to commit</span>}
                <Pill tone={changeKind(c.code).tone}>{changeKind(c.code).label}</Pill>
              </li>
            ))}
          </ul>
          <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <h2 className="min-w-0 flex-1 text-[0.8125rem] font-medium">Diff</h2>
              <CopyButton text={diff} label="Copy diff" />
            </div>
            {diff.trim() ? <Diff text={diff} /> : <p className="px-4 py-10 text-center text-sm text-muted-foreground">No diff to show.</p>}
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Read-only view of uncommitted changes in this repository. New files that Git isn't tracking yet are listed without a diff.
      </p>
    </>
  )
}

function Uploads({ w, uploads }: { w: Workspace; uploads: Upload[] }) {
  const db = useDb()
  const me = useMe()
  const input = React.useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = React.useState(false)
  const [progress, setProgress] = React.useState<string | null>(null)
  const [errors, setErrors] = React.useState<string[]>([])
  const [busy, run] = useBusy()

  const add = (files: File[]) =>
    run(async () => {
      setErrors([])
      for (const [i, file] of files.entries()) {
        setProgress(`Uploading ${file.name} (${i + 1} of ${files.length})…`)
        await new Promise((resolve) => setTimeout(resolve, 400))
        const r = addUpload(w.id, { name: file.name, type: file.type, size: file.size }, me.id)
        if (r.ok) toast.success(`Uploaded ${file.name}`)
        else setErrors((e) => [...e, `${file.name}: ${r.error}`])
      }
      setProgress(null)
    })

  const remove = async (u: Upload) => {
    const confirmed = await confirm({
      title: `Delete “${u.filename}”?`,
      description: "The file is removed from this workspace. Past messages keep its name, but the agent can no longer read it.",
      confirmText: "Delete",
      destructive: true,
    })
    if (!confirmed) return
    deleteUpload(u.id)
    toast.success("Upload deleted")
  }

  return (
    <>
      <div
        className={cn(
          "mb-4 flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center transition-colors",
          dragging && "border-brand bg-brand/5",
        )}
        aria-busy={busy}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(!busy)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (e.dataTransfer.files.length) void add(Array.from(e.dataTransfer.files))
        }}
      >
        <UploadIcon className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm">
          Drop files here or{" "}
          <button
            type="button"
            aria-disabled={busy}
            className="rounded font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => !busy && input.current?.click()}
          >
            choose files
          </button>
        </p>
        <p className="text-xs text-muted-foreground">
          Up to {db.config.workspaces.max_upload_mb} MB each. The agent can read uploads but not change them. Every upload is checked for suspicious
          instructions.
        </p>
        {progress && <Busy className="text-sm text-foreground">{progress}</Busy>}
        {errors.length > 0 && (
          <ul role="alert" className="space-y-1 text-sm text-destructive">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ""
            if (files.length) void add(files)
          }}
        />
      </div>
      {uploads.length === 0 ? (
        <EmptyState icon={<UploadIcon />} title="No uploads yet" description="Files you attach to messages are stored here." />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table aria-label="Uploads">
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead className="hidden w-24 text-right md:table-cell">Size</TableHead>
                <TableHead className="hidden w-48 md:table-cell">Uploaded</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {uploads.map((u) => {
                const uploaded = `${relTime(u.created)} by ${userName(db, u.uploadedBy)}`
                return (
                  <TableRow key={u.id}>
                    <TableCell className="max-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="truncate font-mono text-[0.8125rem]">{u.filename}</span>
                        </span>
                        {u.piFlagged && <PiBadge />}
                        <span className="w-full text-xs text-muted-foreground md:hidden">
                          {bytes(u.sizeBytes)} · {uploaded}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-right text-muted-foreground tabular-nums md:table-cell">{bytes(u.sizeBytes)}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell" title={fullTime(u.created)}>
                      {uploaded}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-0.5">
                        <IconBtn
                          label={`Download ${u.filename}`}
                          size="icon-sm"
                          onClick={() => download(u.filename, `(${u.filename}: simulated upload content)`)}
                        >
                          <DownloadIcon />
                        </IconBtn>
                        <IconBtn label={`Delete ${u.filename}`} size="icon-sm" onClick={() => void remove(u)}>
                          <Trash2Icon />
                        </IconBtn>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {uploads.some((u) => u.piFlagged) && (
        <p className="mt-2 text-xs text-muted-foreground">
          “Suspicious content” marks files that look like they may be trying to give the agent instructions. The agent is warned and treats them as information
          only.
        </p>
      )}
    </>
  )
}

const TABS = ["files", "changes", "uploads"] as const
type Tab = (typeof TABS)[number]

export function FilesPage() {
  const db = useDb()
  const me = useMe()
  const params = useParams()
  const [search, setSearch] = useSearchParams()
  const w = db.workspaces.find((x) => x.id === params.wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceUnavailable workspace={w} />
  const path = (params["*"] ?? "").split("/").filter(Boolean).join("/")
  const tab = TABS.find((t) => t === search.get("tab")) ?? "files"
  const uploads = db.uploads.filter((u) => u.workspaceId === w.id)

  return (
    <>
      <TopBar border>
        <span className="truncate text-sm font-medium">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8">
          <PageHeader title="Files" description="Browse what's in this workspace, review the agent's changes, and manage uploads." />
          <DiskMeter workspace={w} />
          <Tabs value={tab} onValueChange={(v) => setSearch(v === "files" ? {} : { tab: v })} className="mt-6">
            <TabsList className="mb-2">
              <TabsTrigger value="files">Browse</TabsTrigger>
              <TabsTrigger value="changes">Changes</TabsTrigger>
              <TabsTrigger value="uploads">
                Uploads
                {uploads.length > 0 && <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">{uploads.length}</span>}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="files">
              <Crumbs w={w} path={path} />
              <Browse w={w} path={path} />
            </TabsContent>
            <TabsContent value="changes">
              <Crumbs w={w} path={path} />
              <Changes w={w} path={path} />
            </TabsContent>
            <TabsContent value="uploads">
              <Uploads w={w} uploads={uploads} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </>
  )
}
