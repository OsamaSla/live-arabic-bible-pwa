import { Component, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import { AccessGate } from './components/AccessGate';

// Route-level code splitting keeps the landing page light; the host and join
// flows load their chunks (and Firebase, lazily) only when opened.
const HostPage = lazy(() => import('./pages/HostPage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const EditorPage = lazy(() => import('./pages/EditorPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function RouteFallback() {
  return (
    <div className="route-fallback" role="status" aria-live="polite">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span>جارٍ التحميل…</span>
    </div>
  );
}

interface BoundaryState {
  failed: boolean;
}

/** Last-resort boundary so a rendering bug never leaves a blank RTL page. */
class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled UI error', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page page-centered">
        <main className="container-narrow">
          <section className="card ended-card stack-md" role="alert">
            <h1>حدث خطأ غير متوقع</h1>
            <p className="ended-reason">
              نعتذر عن ذلك. أعد تحميل الصفحة للمتابعة؛ وإذا استمرت المشكلة فأغلق التبويب وافتحه من جديد.
            </p>
            <div className="ended-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>
                إعادة تحميل الصفحة
              </button>
              <Link to="/" className="btn btn-ghost btn-lg" onClick={() => this.setState({ failed: false })}>
                الصفحة الرئيسية
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }
}

export default function App() {
  // Vite sets BASE_URL to the configured base (e.g. /live-arabic-bible-pwa/).
  // React Router's basename must not have a trailing slash.
  const basename = import.meta.env.BASE_URL.replace(/\/+$/, '');
  return (
    <AppErrorBoundary>
      <BrowserRouter basename={basename}>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            {/* Speaker-only access gate: listeners join with the room code alone. */}
            <Route
              path="/host"
              element={
                <AccessGate>
                  <HostPage />
                </AccessGate>
              }
            />
            <Route path="/join" element={<JoinPage />} />
            {/* Owner control panel: uses its own editor (admin) code. */}
            <Route path="/editor" element={<EditorPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
