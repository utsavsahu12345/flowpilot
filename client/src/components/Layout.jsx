import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { CreditCard, Globe, LogOut, Menu, Sparkles, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

function Logo() {
  return (
    <Link to="/websites" className="flex items-center gap-2.5 font-semibold tracking-tight text-slate-900">
      <img src="/favicon.svg" alt="" className="h-8 w-8" />
      <span className="text-[15px]">FlowPilot</span>
    </Link>
  );
}

function PlanCard({ user, plans }) {
  const plan = plans.find((p) => p.id === user.plan);
  if (!plan) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-indigo-50 to-white p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500">Current plan</span>
        <span className="rounded-md bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase">{plan.name}</span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
        {plan.maxSites == null ? 'Unlimited websites' : `Up to ${plan.maxSites} website${plan.maxSites > 1 ? 's' : ''}`}
        {plan.ai ? ' · AI suggestions' : ' · no AI suggestions'}
      </p>
      {user.plan !== 'business' && (
        <Link to="/billing" className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Upgrade plan
        </Link>
      )}
    </div>
  );
}

function Sidebar({ onNavigate }) {
  const { user, plans, logout } = useAuth();
  const links = [
    { to: '/websites', label: 'Websites', icon: Globe },
    { to: '/billing', label: 'Billing & plan', icon: CreditCard },
    ...(user?.role === 'admin' ? [{ to: '/admin', label: 'Admin', icon: Users }] : []),
  ];
  const initial = (user?.name || user?.email || '?').charAt(0).toUpperCase();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center px-5">
        <Logo />
      </div>
      <nav className="flex-1 space-y-0.5 px-3 py-2" aria-label="Main">
        <p className="px-2 pb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Workspace</p>
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={`h-[18px] w-[18px] ${isActive ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-600'}`} aria-hidden="true" />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-3 p-3">
        {user && <PlanCard user={user} plans={plans} />}
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white" aria-hidden="true">
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">{user?.name || 'Account'}</p>
            <p className="truncate text-xs text-slate-500">{user?.email}</p>
          </div>
          <button onClick={logout} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Log out" title="Log out">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  // Close the mobile drawer whenever the route changes.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    if (open) setOpen(false);
  }
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <Sidebar />
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
        <Logo />
        <button className="rounded-md p-2 text-slate-600 hover:bg-slate-100" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}>
          <Menu className="h-5 w-5" />
        </button>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-xl">
            <button className="absolute top-4 right-3 rounded-md p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => setOpen(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main className="lg:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-indigo-50/60 via-slate-50 to-slate-50 px-4 py-10">
      <Link to="/" className="mb-8 flex items-center gap-2.5 text-lg font-semibold tracking-tight">
        <img src="/favicon.svg" alt="" className="h-9 w-9" /> FlowPilot
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-5 text-sm text-slate-600">{footer}</div>}
      <p className="mt-10 text-xs text-slate-400">Scheduled website audits with AI suggestions</p>
    </div>
  );
}
