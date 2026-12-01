import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router'
import AppShell from './layout/AppShell.jsx'

// Each page is its own chunk (CodeMirror, Recharts and the SVG pages load only when visited).
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'))
const Editor = lazy(() => import('./pages/Editor.jsx'))
const Execution = lazy(() => import('./pages/Execution.jsx'))
const Predictor = lazy(() => import('./pages/Predictor.jsx'))
const Pipeline = lazy(() => import('./pages/Pipeline.jsx'))
const Datapath = lazy(() => import('./pages/Datapath.jsx'))
const Signals = lazy(() => import('./pages/Signals.jsx'))
const Compare = lazy(() => import('./pages/Compare.jsx'))
const History = lazy(() => import('./pages/History.jsx'))

const page = (Component) => (
  <Suspense fallback={<div className="py-20 text-center text-sm text-fog">Loading…</div>}>
    <Component />
  </Suspense>
)

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={page(Dashboard)} />
          <Route path="editor" element={page(Editor)} />
          <Route path="execution" element={page(Execution)} />
          <Route path="predictor" element={page(Predictor)} />
          <Route path="pipeline" element={page(Pipeline)} />
          <Route path="datapath" element={page(Datapath)} />
          <Route path="signals" element={page(Signals)} />
          <Route path="compare" element={page(Compare)} />
          <Route path="history" element={page(History)} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
