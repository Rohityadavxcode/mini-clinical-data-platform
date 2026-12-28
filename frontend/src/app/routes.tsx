import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "../components/layout/AppShell";
import { LoadingSkeleton } from "../components/common/ui";

const Overview = lazy(() => import("../pages/Overview"));
const DataPipeline = lazy(() => import("../pages/DataPipeline"));
const DataQuality = lazy(() => import("../pages/DataQuality"));
const ResearchWorkspace = lazy(() => import("../pages/ResearchWorkspace"));
const PatientAnalytics = lazy(() => import("../pages/PatientAnalytics"));
const PrivacyGovernance = lazy(() => import("../pages/PrivacyGovernance"));
const Assistant = lazy(() => import("../pages/Assistant"));
const Settings = lazy(() => import("../pages/Settings"));
const Showcase = lazy(() => import("../pages/Showcase"));

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            <Suspense fallback={<LoadingSkeleton cards={3} height={140} />}>
              <Showcase />
            </Suspense>
          }
        />
        <Route path="/showcase" element={<Navigate to="/" replace />} />
        <Route element={<AppShell />}>
          <Route
            path="/overview"
            element={
              <Suspense fallback={<LoadingSkeleton />}>
                <Overview />
              </Suspense>
            }
          />
          <Route
            path="/pipeline"
            element={
              <Suspense fallback={<LoadingSkeleton cards={3} height={96} />}>
                <DataPipeline />
              </Suspense>
            }
          />
          <Route
            path="/quality"
            element={
              <Suspense fallback={<LoadingSkeleton />}>
                <DataQuality />
              </Suspense>
            }
          />
          <Route
            path="/research"
            element={
              <Suspense fallback={<LoadingSkeleton cards={3} height={112} />}>
                <ResearchWorkspace />
              </Suspense>
            }
          />
          <Route
            path="/analytics"
            element={
              <Suspense fallback={<LoadingSkeleton cards={4} height={98} />}>
                <PatientAnalytics />
              </Suspense>
            }
          />
          <Route
            path="/privacy"
            element={
              <Suspense fallback={<LoadingSkeleton />}>
                <PrivacyGovernance />
              </Suspense>
            }
          />
          <Route
            path="/assistant"
            element={
              <Suspense fallback={<LoadingSkeleton cards={2} />}>
                <Assistant />
              </Suspense>
            }
          />
          <Route
            path="/settings"
            element={
              <Suspense fallback={<LoadingSkeleton cards={2} />}>
                <Settings />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
