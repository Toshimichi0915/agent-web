import * as React from "react"
import { Navigate, Route, Routes, useLocation, useParams } from "react-router"

import { AppShell } from "@/components/layout/app-shell"
import { Spinner } from "@/components/ui/spinner"
import { myWorkspaces } from "@/lib/perms"
import { bootEngine } from "@/lib/sim"
import { useDb, useMe } from "@/lib/store"
import { useThemeSync } from "@/lib/theme"
import { lastWorkspaceId } from "@/lib/ui"
import { EnrollPage, LoginPage } from "@/pages/auth"
import { FilesPage } from "@/pages/files"
import { InboxPage } from "@/pages/inbox"
import { InstructionsPage } from "@/pages/instructions"
import { NewSessionPage } from "@/pages/new-session"
import { ServicesPage } from "@/pages/services"
import { SettingsPage } from "@/pages/settings"
import { SshPage } from "@/pages/ssh"
import { WebAppsPage } from "@/pages/web"
import { WorkspacePage } from "@/pages/workspace"

const SessionPage = React.lazy(() => import("@/pages/session").then((m) => ({ default: m.SessionPage })))
const SchedulesPage = React.lazy(() => import("@/pages/schedules").then((m) => ({ default: m.SchedulesPage })))

function Lazy({ children }: { children: React.ReactNode }) {
  return (
    <React.Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      }
    >
      {children}
    </React.Suspense>
  )
}

function Home() {
  const db = useDb()
  const me = useMe()
  const mine = myWorkspaces(db, me)
  const last = lastWorkspaceId()
  const target = mine.find((w) => w.id === last) ?? mine[0]
  if (!target) return <Navigate to="/settings/workspaces" replace />
  return <Navigate to={`/w/${target.id}`} replace />
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const signedIn = useDb().authUserId
  const location = useLocation()
  if (!signedIn) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  return <>{children}</>
}

function SettingsRedirect() {
  const { wid } = useParams()
  return <Navigate to={`/settings/workspace/${wid}/general`} replace />
}

export default function App() {
  React.useEffect(() => bootEngine(), [])
  useThemeSync()
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/enroll" element={<EnrollPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/w/:wid" element={<WorkspacePage />} />
        <Route path="/w/:wid/new" element={<NewSessionPage />} />
        <Route
          path="/w/:wid/s/:sid"
          element={
            <Lazy>
              <SessionPage />
            </Lazy>
          }
        />
        <Route
          path="/w/:wid/schedules"
          element={
            <Lazy>
              <SchedulesPage />
            </Lazy>
          }
        />
        <Route path="/w/:wid/files/*" element={<FilesPage />} />
        <Route path="/w/:wid/instructions" element={<InstructionsPage />} />
        <Route path="/w/:wid/ssh" element={<SshPage />} />
        <Route path="/w/:wid/apps" element={<WebAppsPage />} />
        <Route path="/w/:wid/services" element={<ServicesPage />} />
        <Route path="/w/:wid/settings" element={<SettingsRedirect />} />
        <Route path="/settings" element={<Navigate to="/settings/profile" replace />} />
        <Route path="/settings/workspace/:wid/:section" element={<SettingsPage group="workspace" />} />
        <Route path="/settings/admin/:section" element={<SettingsPage group="admin" />} />
        <Route path="/settings/:section" element={<SettingsPage group="account" />} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  )
}
