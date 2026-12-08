// Simulated sign-in browsers ("login VMs") used to capture browser-login credentials.
import { saveCredential, type Result } from "./actions"
import { nowIso, uid } from "./format"
import { getDb, getMe, mutate } from "./store"
import type { Confidentiality, ID, LoginVm, LoginVmPreview, Principal, Scope, StorageDomain } from "./types"

export const LOGIN_VM_MINUTES = 15

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

export type LoginVmBody = { targetScope: Scope; targetCredentialId: ID | null; workspaceId: ID | null; startUrl?: string }

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}

const live = (vm: LoginVm) => Date.parse(vm.expiresAt) > Date.now()

export function startLoginVm(body: LoginVmBody): Promise<Result<{ id: ID; expiresAt: string }>> {
  const me = getMe()
  const url = body.startUrl?.trim() ?? ""
  if (url && !/^https?:\/\//i.test(url)) return Promise.resolve(fail("Enter the full address, starting with https://."))
  if (url && !hostOf(url)) return Promise.resolve(fail("That address can't be opened. Check it and try again."))
  const db = getDb()
  if (body.targetCredentialId && !db.credentials.some((c) => c.id === body.targetCredentialId)) return Promise.resolve(fail("Credential not found."))
  if (db.loginVms.filter((vm) => vm.userId !== me.id && live(vm)).length >= db.config.vm.max_login)
    return Promise.resolve(fail("Every sign-in browser on this server is in use. Try again in a few minutes."))
  const vm: LoginVm = {
    id: uid("lvm"),
    userId: me.id,
    targetScope: body.targetScope,
    targetCredentialId: body.targetCredentialId,
    workspaceId: body.workspaceId,
    startUrl: url,
    signedIn: false,
    created: nowIso(),
    expiresAt: new Date(Date.now() + LOGIN_VM_MINUTES * 60_000).toISOString(),
  }
  return new Promise((resolve) =>
    setTimeout(() => {
      mutate((d) => {
        d.loginVms = [...d.loginVms.filter((x) => x.userId !== me.id && live(x)), vm]
      })
      resolve({ ok: true, value: { id: vm.id, expiresAt: vm.expiresAt } })
    }, 1400),
  )
}

export function closeLoginVm(id: ID): Promise<Result> {
  mutate((d) => {
    d.loginVms = d.loginVms.filter((vm) => vm.id !== id)
  })
  return Promise.resolve({ ok: true, value: undefined })
}

/** Demo: marks the simulated browser as signed in, so it holds cookies for the site and its sign-on service. */
export function simulateLoginVmSignIn(id: ID, url: string) {
  mutate((d) => {
    const vm = d.loginVms.find((x) => x.id === id)
    if (!vm) return
    vm.signedIn = true
    if (url) vm.startUrl = url
  })
}

const stored = (domain: string, salt: number): StorageDomain => {
  const h = [...domain].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, salt)
  return { domain, cookies: 2 + (h % 7), origins: h % 3 }
}

function captured(vm: LoginVm): StorageDomain[] {
  const host = hostOf(vm.startUrl)
  if (!vm.signedIn || !host) return []
  const parent = host.split(".").slice(-2).join(".")
  return [stored(host, 7), stored(`sso.${parent}`, 11), stored("fonts.example-cdn.net", 3)]
}

const covers = (domain: string, d: StorageDomain) => d.domain === domain || d.domain.endsWith(`.${domain}`)

export function previewLoginVm(id: ID, domains: string[]): Promise<Result<LoginVmPreview>> {
  const vm = getDb().loginVms.find((x) => x.id === id)
  if (!vm || !live(vm)) return Promise.resolve(fail("This sign-in browser has closed."))
  const all = captured(vm)
  const value = {
    domains: domains.map((domain) => {
      const hits = all.filter((d) => covers(domain, d))
      return { domain, cookies: hits.reduce((n, d) => n + d.cookies, 0), origins: hits.reduce((n, d) => n + d.origins, 0) }
    }),
    captured: all,
  }
  return new Promise((resolve) => setTimeout(() => resolve({ ok: true, value }), 300))
}

export function saveLoginVm(
  id: ID,
  body: { name: string; description: string; targetDomains: string[]; confidentiality: Confidentiality; acl: Principal[] },
): Result<ID> {
  const db = getDb()
  const vm = db.loginVms.find((x) => x.id === id)
  if (!vm || !live(vm)) return fail("This sign-in browser has closed, so there is nothing to save.")
  const domains = [...new Set(body.targetDomains.map((d) => d.trim().toLowerCase().replace(/^\./, "")).filter(Boolean))]
  if (!domains.length) return fail("Add at least one site to keep the sign-in for.")
  const storage = captured(vm).filter((d) => domains.some((domain) => covers(domain, d)))
  if (!storage.length) return fail("The browser has no sign-in data for these sites yet. Sign in first, or check the sites listed.")
  const existing = db.credentials.find((c) => c.id === vm.targetCredentialId)
  const r = existing
    ? saveCredential({ ...existing, targetDomains: domains, storage }, vm.userId)
    : saveCredential(
        {
          id: null,
          scope: vm.targetScope,
          name: body.name,
          kind: "storage_state",
          description: body.description,
          confidentiality: vm.targetScope === "global" ? body.confidentiality : "PRIVATE",
          targetDomains: domains,
          env: [],
          storage,
          acl: vm.targetScope === "global" ? body.acl : [],
        },
        vm.userId,
      )
  if (r.ok) void closeLoginVm(id)
  return r
}
