import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './context/AuthContext.jsx';
import Layout from './components/Layout.jsx';
import { Spinner } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Websites from './pages/Websites.jsx';
import WebsiteDetail from './pages/WebsiteDetail.jsx';
import Billing from './pages/Billing.jsx';
import Admin from './pages/Admin.jsx';

function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center text-indigo-600" role="status" aria-label="Loading">
      <Spinner className="h-8 w-8" />
    </div>
  );
}

function RequireAuth({ children, role }) {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status !== 'authenticated') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (role && user.role !== role) return <Navigate to="/websites" replace />;
  return children;
}

function GuestOnly({ children }) {
  const { status } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'authenticated') return <Navigate to="/websites" replace />;
  return children;
}

function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="text-5xl font-bold text-slate-300">404</p>
      <p className="mt-2 text-slate-600">This page does not exist.</p>
      <a href="/websites" className="mt-4 inline-block text-indigo-600 hover:underline">
        Go to dashboard
      </a>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Navigate to="/websites" replace />} />
        <Route path="/websites" element={<Websites />} />
        <Route path="/websites/:id" element={<WebsiteDetail />} />
        <Route path="/billing" element={<Billing />} />
        <Route path="/admin" element={<RequireAuth role="admin"><Admin /></RequireAuth>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
