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
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { TopBar } from "@/components/layout/app-shell"
import { Callout, CopyButton, EmptyState, IconBtn, PiBadge, Pill, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { addUpload, clearCache, containsGit, deletePath, deleteUpload, editWorkspaceFile, nodeSize } from "@/lib/actions"
import { bytes, mb, plural, relTime } from "@/lib/format"
import { isMember, userName } from "@/lib/perms"
import { workspaceFileUrl } from "@/lib/skills"
import { diskUsedMb, sshConnectedUsers, sshHomesTotal } from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import type { FsNode, GitFileChange, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { WorkspaceMissing } from "@/pages/new-session"

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function resolve(root: FsNode, parts: string[]): FsNode | null {
  let cur = root
  for (const p of parts) {
    const next = cur.children?.find((c) => c.name === p)
    if (!next) return null
    cur = next
  }
  return cur
}

// ───────────────────────── disk meter ─────────────────────────

export function DiskMeter({ workspace: w, showClear = true }: { workspace: Workspace; showClear?: boolean }) {
  const db = useDb()
  const used = diskUsedMb(w)
  const pct = (used / w.quotaMb) * 100
  const warn = pct >= 85
  const over = pct >= 100
  const seg = (v: number) => `${Math.min(100, (v / w.quotaMb) * 100)}%`
  const buckets = [
    { key: "workspace", label: "Project files", hint: "Everything in this workspace", v: w.usageMb.workspace, color: "bg-sky-500" },
    { key: "cache", label: "Caches", hint: "Downloaded packages and build output", v: w.usageMb.cache, color: "bg-violet-500" },
    { key: "uploads", label: "Uploads", hint: "Files people attached", v: w.usageMb.uploads, color: "bg-emerald-500" },
    { key: "shell", label: "SSH home folders", hint: "Members' private home folders (~)", v: sshHomesTotal(w), color: "bg-amber-500" },
  ]
  const running = db.sessions.some((s) => s.workspaceId === w.id && s.status === "running")
  const sshUsers = sshConnectedUsers(db, w.id)
  const clearBlocked = running
    ? "Caches can't be cleared while a session is running here."
    : sshUsers.length
      ? `Caches can't be cleared while someone is connected over SSH (${sshUsers.join(", ")}).`
      : null
  const clear = async () => {
    if (
      await confirm({
        title: "Clear caches?",
        description: `Frees ${mb(w.usageMb.cache)} of package and build caches (npm, pip, cargo, Go modules). Idle sessions and SSH sandboxes on this workspace restart the next time they are used, and the first build afterwards is slower. Your files are not touched.`,
        confirmText: "Clear caches",
      })
    )
      toastResult(clearCache(w.id), "Cache cleared")
  }
  return (
    <div className={cn("rounded-xl border bg-card p-4", warn && "border-amber-600/40")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 text-sm">
          <HardDriveIcon className="size-4 text-muted-foreground" />
          <span className="font-medium">Disk usage</span>
          <span
            className={cn(
              "text-muted-foreground tabular-nums",
              warn && "font-medium text-amber-700 dark:text-amber-400",
              over && "text-rose-700 dark:text-rose-400",
            )}
          >
            {mb(used)} of {mb(w.quotaMb)} ({Math.round(pct)}%)
          </span>
          {warn && <Pill tone={over ? "rose" : "amber"}>{over ? "Over quota" : "Almost full"}</Pill>}
        </div>
        {showClear && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void clear()}
            disabled={w.usageMb.cache === 0 || !!clearBlocked}
            aria-describedby={clearBlocked ? `clear-why-${w.id}` : undefined}
          >
            Clear caches
          </Button>
        )}
      </div>
      {showClear && clearBlocked && w.usageMb.cache > 0 && (
        <p id={`clear-why-${w.id}`} className="mt-1 text-right text-xs text-muted-foreground">
          {clearBlocked}
        </p>
      )}
      <div
        className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`Disk usage ${Math.round(pct)}% of quota: ${buckets.map((b) => `${b.label} ${mb(b.v)}`).join(", ")}`}
      >
        {buckets.map((b) => (
          <span key={b.key} className={cn("h-full border-r border-background last:border-r-0", b.color)} style={{ width: seg(b.v) }} />
        ))}
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[0.8125rem] sm:grid-cols-2">
        {buckets.map((b) => (
          <div key={b.key} className="flex items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-sm", b.color)} aria-hidden />
            <dt className="font-mono">{b.label}</dt>
            <dd className="ml-auto text-muted-foreground tabular-nums sm:ml-0">{mb(b.v)}</dd>
            <span className="hidden text-xs text-muted-foreground lg:inline">· {b.hint}</span>
          </div>
        ))}
      </dl>
      {warn && (
        <p className="mt-3 text-[0.8125rem] text-amber-800 dark:text-amber-300">
          {over
            ? "This workspace is over its quota. New turns are refused until you free up space."
            : "This workspace is at 85% or more of its quota. Sessions fail when it fills up."}{" "}
          Delete files or uploads, clear caches, or reset{" "}
          <Link to={`/settings/workspace/${w.id}/ssh`} className="underline underline-offset-2">
            SSH home folders
          </Link>
          .
        </p>
      )}
    </div>
  )
}

// ───────────────────────── files tab ─────────────────────────

function FilesTab({ w, parts }: { w: Workspace; parts: string[] }) {
  const navigate = useNavigate()
  const base = `/w/${w.id}/files`
  const node = resolve(w.files, parts)
  const path = parts.join("/")
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState("")

  React.useEffect(() => {
    setEditing(false)
  }, [w.id, path])

  const remove = async (target: FsNode, targetPath: string) => {
    const git = containsGit(target)
    const okd = await confirm({
      title: `Delete ${target.type === "dir" ? "folder" : "file"} “${target.name}”?`,
      description: (
        <>
          <p>
            <span className="font-mono text-foreground">{targetPath}</span> ({bytes(nodeSize(target))}) is permanently deleted from the workspace. This cannot
            be undone.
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
      requireText: git ? target.name : undefined,
    })
    if (!okd) return
    if (toastResult(deletePath(w.id, targetPath), `Deleted ${target.name}`) && (targetPath === path || path.startsWith(`${targetPath}/`)))
      navigate(workspaceFileUrl(w.id, targetPath.split("/").slice(0, -1).join("/")))
  }

  const crumbs = (
    <nav aria-label="Path" className="mb-3 flex flex-wrap items-center gap-0.5 font-mono text-[0.8125rem]">
      <Link to={base} className="rounded px-1 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
        Files
      </Link>
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
          {i === parts.length - 1 ? (
            <span aria-current="page" className="px-1 py-0.5 font-medium">
              {p}
            </span>
          ) : (
            <Link
              to={workspaceFileUrl(w.id, parts.slice(0, i + 1).join("/"))}
              className="rounded px-1 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {p}
            </Link>
          )}
        </React.Fragment>
      ))}
    </nav>
  )

  if (!node)
    return (
      <>
        {crumbs}
        <EmptyState
          icon={<FileIcon />}
          title="This path no longer exists"
          description="It may have been deleted or moved by a session."
          action={
            <Button asChild variant="outline">
              <Link to={base}>Back to all files</Link>
            </Button>
          }
        />
      </>
    )

  if (node.type === "file") {
    const lines = (node.content ?? "").split("\n")
    const dirty = editing && draft !== (node.content ?? "")
    const startEdit = () => {
      setDraft(node.content ?? "")
      setEditing(true)
    }
    const cancelEdit = async () => {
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
    const saveEdit = () => {
      if (toastResult(editWorkspaceFile(w.id, path, draft), `Saved ${node.name}`)) {
        setEditing(false)
      }
    }
    return (
      <>
        {crumbs}
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
            <FileTextIcon className="size-4 text-muted-foreground" />
            <span className="font-mono text-sm font-medium">{node.name}</span>
            <span className="text-xs text-muted-foreground">
              {bytes(nodeSize(node))}
              {node.modified ? ` · modified ${relTime(node.modified)}` : ""}
            </span>
            {dirty && <Pill tone="amber">Unsaved changes</Pill>}
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {!node.binary && !editing && (
                <>
                  <CopyButton text={node.content ?? ""} label="Copy file contents" />
                  <Button variant="outline" size="sm" onClick={startEdit}>
                    <PencilIcon /> Edit
                  </Button>
                </>
              )}
              {editing ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => void cancelEdit()}>
                    <XIcon /> Cancel
                  </Button>
                  <Button size="sm" disabled={!dirty} onClick={saveEdit}>
                    <CheckIcon /> Save file
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" onClick={() => download(node.name, node.content ?? "")}>
                    <DownloadIcon /> Download
                  </Button>
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => void remove(node, path)}>
                    <Trash2Icon /> Delete
                  </Button>
                </>
              )}
            </div>
          </div>
          {node.binary ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">Binary file — download it to view.</p>
          ) : editing ? (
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
          ) : (
            <pre tabIndex={0} aria-label={`Contents of ${node.name}`} className="max-h-[65svh] overflow-auto py-2 font-mono text-xs leading-relaxed">
              {lines.map((l, i) => (
                <div key={i} className="flex">
                  <span className="w-12 shrink-0 pr-3 text-right text-muted-foreground/70 select-none" aria-hidden>
                    {i + 1}
                  </span>
                  <span className="pr-4 whitespace-pre">{l || " "}</span>
                </div>
              ))}
            </pre>
          )}
        </div>
      </>
    )
  }

  const children = [...(node.children ?? [])]
    .filter((c) => c.name !== ".git")
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
  return (
    <>
      {crumbs}
      {node.hasGit && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-[0.8125rem]">
          <FolderGit2Icon className="size-4 text-muted-foreground" />
          <span>This folder is a Git repository.</span>
          <Button asChild variant="link" size="sm" className="h-auto p-0">
            <Link to={`${base}?tab=changes&repo=${encodeURIComponent(path)}`}>View uncommitted changes</Link>
          </Button>
        </div>
      )}
      {children.length === 0 ? (
        <EmptyState
          icon={<FolderIcon />}
          title="This folder is empty"
          description={parts.length === 0 ? "Start a session and the agent's files will appear here." : undefined}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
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
              {children.map((c) => {
                const cp = [...parts, c.name].join("/")
                return (
                  <TableRow key={c.name}>
                    <TableCell className="max-w-0">
                      <Link
                        to={workspaceFileUrl(w.id, cp)}
                        className="flex items-center gap-2 rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {c.type === "dir" ? (
                          c.hasGit ? (
                            <FolderGit2Icon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                          )
                        ) : (
                          <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate font-mono text-[0.8125rem]">{c.name}</span>
                        {c.hasGit && <Pill icon={<GitBranchIcon />}>git repo</Pill>}
                      </Link>
                    </TableCell>
                    <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{bytes(nodeSize(c))}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{c.modified ? relTime(c.modified) : "—"}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.name}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {c.type === "file" && (
                            <DropdownMenuItem onSelect={() => download(c.name, c.content ?? "")}>
                              <DownloadIcon /> Download
                            </DropdownMenuItem>
                          )}
                          {c.hasGit && (
                            <DropdownMenuItem asChild>
                              <Link to={`${base}?tab=changes&repo=${encodeURIComponent(cp)}`}>
                                <GitCompareIcon /> View changes
                              </Link>
                            </DropdownMenuItem>
                          )}
                          {(c.type === "file" || c.hasGit) && <DropdownMenuSeparator />}
                          <DropdownMenuItem variant="destructive" onSelect={() => void remove(c, cp)}>
                            <Trash2Icon /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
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

// ───────────────────────── changes tab ─────────────────────────

const STATUS: Record<GitFileChange["status"], { label: string; tone: "amber" | "emerald" | "rose" | "neutral" | "sky" }> = {
  M: { label: "Modified", tone: "amber" },
  A: { label: "Added", tone: "emerald" },
  D: { label: "Deleted", tone: "rose" },
  "??": { label: "New file", tone: "neutral" },
  R: { label: "Renamed", tone: "sky" },
}

function Diff({ text }: { text: string }) {
  return (
    <pre tabIndex={0} className="max-h-[55svh] overflow-auto py-2 font-mono text-xs leading-relaxed">
      {text
        .split("\n")
        .filter((l) => !/^(diff --git |index [0-9a-f]+\.\.|--- |\+\+\+ |new file mode|deleted file mode)/.test(l))
        .map((l, i) => {
          const add = l.startsWith("+") && !l.startsWith("+++")
          const del = l.startsWith("-") && !l.startsWith("---")
          const hunk = l.startsWith("@@")
          return (
            <div
              key={i}
              className={cn(
                "px-3 whitespace-pre",
                add && "bg-emerald-500/12 text-emerald-900 dark:text-emerald-200",
                del && "bg-rose-500/12 text-rose-900 dark:text-rose-200",
                hunk && "bg-sky-500/10 text-sky-800 dark:text-sky-300",
                (l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff")) && "text-muted-foreground",
              )}
            >
              {l || " "}
            </div>
          )
        })}
    </pre>
  )
}

function ChangesTab({ w }: { w: Workspace }) {
  const db = useDb()
  const [params, setParams] = useSearchParams()
  const repoPath = params.get("repo") ?? w.repos[0]?.path ?? ""
  const repo = w.repos.find((r) => r.path === repoPath)
  const [sel, setSel] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const lowDisk = db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb

  React.useEffect(() => {
    setSel(0)
    setLoading(true)
    const t = setTimeout(() => setLoading(false), 700)
    return () => clearTimeout(t)
  }, [repoPath, w.id])

  if (!w.repos.length)
    return (
      <EmptyState
        icon={<GitCompareIcon />}
        title="No Git repositories found"
        description="Folders that contain a .git directory show up here so you can review what the agent changed."
      />
    )
  const change = repo?.changes[sel]

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label htmlFor="repo-select" className="text-sm text-muted-foreground">
          Repository
        </label>
        <Select
          value={repoPath}
          onValueChange={(v) => {
            const next = new URLSearchParams(params)
            next.set("repo", v)
            setParams(next, { replace: true })
          }}
        >
          <SelectTrigger id="repo-select" className="w-56 font-mono text-[0.8125rem]">
            <SelectValue placeholder="Choose a repository" />
          </SelectTrigger>
          <SelectContent>
            {w.repos.map((r) => (
              <SelectItem key={r.path} value={r.path} className="font-mono text-[0.8125rem]">
                {r.path || "."}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {repo && !loading && (
          <>
            <Pill icon={<GitBranchIcon />}>{repo.branch}</Pill>
            {(repo.ahead > 0 || repo.behind > 0) && (
              <span className="text-xs text-muted-foreground">
                {[repo.ahead > 0 && `${plural(repo.ahead, "commit")} not pushed yet`, repo.behind > 0 && `${plural(repo.behind, "commit")} behind the remote`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={loading}
          onClick={() => {
            setLoading(true)
            setTimeout(() => setLoading(false), 700)
          }}
        >
          <RefreshCwIcon className={cn(loading && "animate-spin motion-reduce:animate-none")} /> Refresh
        </Button>
      </div>
      {lowDisk ? (
        <Callout tone="rose" title="Not enough disk space on the server">
          The hortus server is low on disk space, so changes can't be shown right now. A System Admin needs to free up space.
        </Callout>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border py-14 text-sm text-muted-foreground" role="status">
          <Spinner /> Checking for changes…
        </div>
      ) : !repo ? (
        <EmptyState icon={<GitCompareIcon />} title="Repository not found" description="Choose a repository from the list." />
      ) : repo.changes.length === 0 ? (
        <EmptyState icon={<GitCompareIcon />} title="No uncommitted changes" description={`Everything on ${repo.branch} has been committed.`} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <ul className="h-fit divide-y overflow-hidden rounded-xl border bg-card" aria-label="Changed files">
            {repo.changes.map((c, i) => (
              <li key={c.path}>
                <button
                  type="button"
                  aria-current={i === sel}
                  onClick={() => setSel(i)}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-2 text-left text-[0.8125rem] outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    i === sel && "bg-muted",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono" title={c.path}>
                    {c.path}
                  </span>
                  {c.staged && (
                    <span className="text-[0.6875rem] text-muted-foreground" title="Marked to be included in the next commit">
                      Ready to commit
                    </span>
                  )}
                  <Pill tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Pill>
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] font-medium">{change?.path}</span>
              {change && <CopyButton text={change.diff} label="Copy diff" />}
            </div>
            {change && <Diff text={change.diff} />}
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">Read-only view of uncommitted changes in this repository.</p>
    </>
  )
}

// ───────────────────────── uploads tab ─────────────────────────

function UploadsTab({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const input = React.useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = React.useState(false)
  const uploads = db.uploads.filter((u) => u.workspaceId === w.id)
  const add = (files: FileList) => {
    for (const f of Array.from(files)) {
      const r = addUpload(w.id, { name: f.name, type: f.type, size: f.size }, me.id)
      if (!r.ok) toast.error(r.error)
      else toast.success(`Uploaded ${r.value.filename}`)
    }
  }
  return (
    <>
      <div
        className={cn(
          "mb-4 flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center transition-colors",
          dragging && "border-brand bg-brand/5",
        )}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (e.dataTransfer.files.length) add(e.dataTransfer.files)
        }}
      >
        <UploadIcon className="size-5 text-muted-foreground" />
        <p className="text-sm">
          Drop files here or{" "}
          <button
            type="button"
            className="rounded font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => input.current?.click()}
          >
            choose files
          </button>
        </p>
        <p className="text-xs text-muted-foreground">
          Up to {db.config.workspaces.max_upload_mb} MB each. The agent can read uploads but not change them. Every upload is checked for suspicious
          instructions.
        </p>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files) add(e.target.files)
            e.target.value = ""
          }}
        />
      </div>
      {uploads.length === 0 ? (
        <EmptyState icon={<UploadIcon />} title="No uploads yet" description="Files you attach to messages are stored here." />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead className="hidden w-24 text-right sm:table-cell">Size</TableHead>
                <TableHead className="hidden w-48 md:table-cell">Uploaded</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {uploads.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="max-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-[0.8125rem]">{u.filename}</span>
                      {u.piFlagged && <PiBadge />}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{bytes(u.sizeBytes)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {relTime(u.created)} by {userName(db, u.uploadedBy)}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-0.5">
                      <IconBtn
                        label={`Download ${u.filename}`}
                        size="icon-sm"
                        onClick={() => download(u.filename, `(${u.filename} — simulated upload content)`)}
                      >
                        <DownloadIcon />
                      </IconBtn>
                      <IconBtn
                        label={`Delete ${u.filename}`}
                        size="icon-sm"
                        onClick={async () => {
                          if (
                            await confirm({
                              title: `Delete “${u.filename}”?`,
                              description: "The file is removed from this workspace. Past messages keep its name, but the agent can no longer read it.",
                              confirmText: "Delete",
                              destructive: true,
                            })
                          ) {
                            deleteUpload(u.id)
                            toast.success("Upload deleted")
                          }
                        }}
                      >
                        <Trash2Icon />
                      </IconBtn>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  )
}

// ───────────────────────── page ─────────────────────────

export function FilesPage() {
  const params = useParams()
  const db = useDb()
  const me = useMe()
  const [search, setSearch] = useSearchParams()
  const w = db.workspaces.find((x) => x.id === params.wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  const parts = (params["*"] ?? "").split("/").filter(Boolean)
  const tab = search.get("tab") === "changes" ? "changes" : search.get("tab") === "uploads" ? "uploads" : "files"
  const changeCount = w.repos.reduce((n, r) => n + r.changes.length, 0)
  const uploadCount = db.uploads.filter((u) => u.workspaceId === w.id).length

  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-4 pt-2 pb-12 sm:px-6">
          <h1 className="mb-1 text-xl font-semibold tracking-tight">Files</h1>
          <p className="mb-5 text-sm text-muted-foreground">Browse what's in this workspace, review the agent's changes, and manage uploads.</p>
          <DiskMeter workspace={w} />
          <Tabs
            value={tab}
            onValueChange={(v) => {
              const next = new URLSearchParams()
              if (v !== "files") next.set("tab", v)
              setSearch(next)
            }}
            className="mt-6"
          >
            <TabsList className="mb-4">
              <TabsTrigger value="files">Browse</TabsTrigger>
              <TabsTrigger value="changes">
                Changes{changeCount > 0 && <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">{changeCount}</span>}
              </TabsTrigger>
              <TabsTrigger value="uploads">
                Uploads{uploadCount > 0 && <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">{uploadCount}</span>}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="files">
              <FilesTab w={w} parts={parts} />
            </TabsContent>
            <TabsContent value="changes">
              <ChangesTab w={w} />
            </TabsContent>
            <TabsContent value="uploads">
              <UploadsTab w={w} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </>
  )
}
