import { FingerprintIcon } from "lucide-react"
import * as React from "react"
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router"
import { toast } from "sonner"

import { Logo } from "@/components/layout/app-shell"
import { DemoTag } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { addPasskey, enroll, login, removePassword } from "@/lib/actions"
import { getDb, useDb } from "@/lib/store"

function AuthFrame({ title, subtitle, children, footer }: { title: string; subtitle: string; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <main className="flex h-svh flex-col items-center overflow-y-auto bg-background px-4 py-10">
      <div className="my-auto w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center text-center">
          <Logo className="mb-4 size-10 rounded-xl [&_svg]:size-5.5" />
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
        </div>
        {children}
        <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
      </div>
    </main>
  )
}

function ErrorText({ id, children }: { id: string; children: React.ReactNode }) {
  if (!children) return null
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

export function LoginPage() {
  const db = useDb()
  const navigate = useNavigate()
  const location = useLocation()
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const from = (location.state as { from?: string } | null)?.from ?? "/"
  if (db.authUserId) return <Navigate to={from} replace />

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) return setError("Enter your password.")
    const r = login(username)
    if (!r.ok) return setError(r.error)
    navigate(from, { replace: true })
  }

  const passkey = () => {
    const name = username.trim().toLowerCase()
    const user =
      getDb().users.find((u) => u.username === name) ?? (name ? undefined : getDb().users.find((u) => getDb().passkeys.some((p) => p.userId === u.id)))
    if (!user || !getDb().passkeys.some((p) => p.userId === user.id)) return setError("No passkey is registered for this account on this device.")
    const r = login(user.username)
    if (!r.ok) return setError(r.error)
    toast.success(`Signed in as ${user.username} with a passkey`)
    navigate(from, { replace: true })
  }

  return (
    <AuthFrame
      title="Sign in to hortus"
      subtitle="Your team's sandboxed coding agent"
      footer={
        <>
          Have an invite code?{" "}
          <Link to="/enroll" className="font-medium text-foreground underline underline-offset-4">
            Create your account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="login-user">Username</Label>
          <Input
            id="login-user"
            className="h-10"
            autoComplete="username webauthn"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={username}
            onChange={(e) => (setUsername(e.target.value), setError(null))}
            aria-invalid={!!error}
            aria-describedby={error ? "login-error" : undefined}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="login-pass">Password</Label>
          <Input
            id="login-pass"
            className="h-10"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => (setPassword(e.target.value), setError(null))}
            aria-invalid={!!error}
            aria-describedby={error ? "login-error" : undefined}
            required
          />
        </div>
        <ErrorText id="login-error">{error}</ErrorText>
        <Button type="submit" size="lg" className="h-10 w-full">
          Sign in
        </Button>
        <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>
        <Button type="button" variant="outline" size="lg" className="h-10 w-full" onClick={passkey}>
          <FingerprintIcon /> Sign in with a passkey
        </Button>
      </form>
      <div className="mt-6 rounded-xl border border-dashed px-3.5 py-3 text-[0.8125rem] text-muted-foreground">
        <p className="mb-1 flex items-center gap-2 font-medium text-foreground">
          Demo accounts <DemoTag />
        </p>
        <p>Any password works. Pick a role to explore:</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[
            ["alice", "System Admin"],
            ["bob", "Workspace Admin"],
            ["carol", "Member"],
          ].map(([name, role]) => (
            <Button
              key={name}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setUsername(name)
                setPassword("demo-password")
                setError(null)
              }}
            >
              {name} · {role}
            </Button>
          ))}
        </div>
      </div>
    </AuthFrame>
  )
}

export function EnrollPage() {
  const db = useDb()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [code, setCode] = React.useState(params.get("code") ?? "")
  const [username, setUsername] = React.useState("")
  const [method, setMethod] = React.useState<"password" | "passkey">("password")
  const [password, setPassword] = React.useState("")
  const [confirmPw, setConfirmPw] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [done, setDone] = React.useState(false)
  if (db.authUserId && !done) return <Navigate to="/" replace />

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (method === "password") {
      if (password.length < 12) return setError("Choose a password with at least 12 characters.")
      if (password !== confirmPw) return setError("The two passwords don't match.")
    }
    setDone(true)
    const r = enroll(code, username)
    if (!r.ok) {
      setDone(false)
      return setError(r.error)
    }
    if (method === "passkey") {
      const id = getDb().authUserId
      if (id) {
        addPasskey(id, "This device")
        removePassword(id)
      }
    }
    toast.success("Welcome to hortus")
    navigate("/", { replace: true })
  }

  return (
    <AuthFrame
      title="Create your account"
      subtitle="Use the one-time invite code a System Admin sent you"
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="enroll-code">Invite code</Label>
          <Input
            id="enroll-code"
            className="h-10 font-mono"
            autoComplete="one-time-code"
            spellCheck={false}
            autoFocus
            value={code}
            onChange={(e) => (setCode(e.target.value), setError(null))}
            placeholder="xxxxxxxx-xxxxxxxx-xxxxxxxx"
            required
          />
          <p className="text-xs text-muted-foreground">
            Demo: use{" "}
            <button
              type="button"
              className="rounded font-mono underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setCode("9f2c41ab-demo-invite")}
            >
              9f2c41ab-demo-invite
            </button>
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="enroll-user">Username</Label>
          <Input
            id="enroll-user"
            className="h-10"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => (setUsername(e.target.value), setError(null))}
            required
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Sign-in method</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Sign-in method">
            {(
              [
                ["password", "Password"],
                ["passkey", "Passkey"],
              ] as const
            ).map(([v, label]) => (
              <Button
                key={v}
                type="button"
                role="radio"
                aria-checked={method === v}
                variant={method === v ? "secondary" : "outline"}
                className="h-10"
                onClick={() => (setMethod(v), setError(null))}
              >
                {v === "passkey" && <FingerprintIcon />} {label}
              </Button>
            ))}
          </div>
        </fieldset>
        {method === "password" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="enroll-pass">Password</Label>
              <Input
                id="enroll-pass"
                className="h-10"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => (setPassword(e.target.value), setError(null))}
                aria-describedby="enroll-pass-hint"
                required
              />
              <p id="enroll-pass-hint" className="text-xs text-muted-foreground">
                At least 12 characters.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="enroll-pass2">Confirm password</Label>
              <Input
                id="enroll-pass2"
                className="h-10"
                type="password"
                autoComplete="new-password"
                value={confirmPw}
                onChange={(e) => (setConfirmPw(e.target.value), setError(null))}
                required
              />
            </div>
          </>
        ) : (
          <p className="rounded-lg bg-muted/60 px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
            Your browser will ask you to create a passkey with your fingerprint, face or security key. You can add a password later in Settings.
          </p>
        )}
        <ErrorText id="enroll-error">{error}</ErrorText>
        <Button type="submit" size="lg" className="h-10 w-full">
          Create account
        </Button>
      </form>
    </AuthFrame>
  )
}
