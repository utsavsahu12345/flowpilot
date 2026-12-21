import { Link } from 'react-router';
import { Bot, CalendarClock, ShieldCheck, Sparkles } from 'lucide-react';

const FEATURES = [
  { icon: CalendarClock, title: 'Scheduled audits', text: 'Daily, hourly or every 15 minutes, run by background jobs.' },
  { icon: ShieldCheck, title: 'SEO, speed & accessibility', text: 'Checks across your homepage and key internal pages.' },
  { icon: Bot, title: 'AI suggestions', text: 'A prioritised to-do list written from every audit report.' },
];

function PreviewCard() {
  const cats = [
    ['SEO', 92],
    ['Performance', 80],
    ['Accessibility', 90],
    ['Technical', 82],
  ];
  return (
    <div className="rounded-2xl border border-white/15 bg-white/10 p-5 shadow-2xl backdrop-blur-md" aria-hidden="true">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-sm font-semibold">E</div>
          <div>
            <p className="text-sm font-medium">edgelinktechnology.com</p>
            <p className="text-xs text-indigo-200">Audited 2 minutes ago</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold">87</p>
          <p className="text-[11px] text-indigo-200">Overall · B</p>
        </div>
      </div>
      <div className="mt-4 space-y-2.5">
        {cats.map(([name, v]) => (
          <div key={name} className="flex items-center gap-3 text-xs">
            <span className="w-24 text-indigo-100">{name}</span>
            <div className="h-1.5 flex-1 rounded-full bg-white/15">
              <div className="h-1.5 rounded-full bg-white" style={{ width: `${v}%` }} />
            </div>
            <span className="w-6 text-right font-medium">{v}</span>
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-start gap-2 rounded-lg bg-white/10 p-3 text-xs leading-relaxed text-indigo-50">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Enable compression and lazy-load the 80 below-the-fold images to lift performance by ~10 points.
      </div>
    </div>
  );
}

export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1fr_1.05fr]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="pointer-events-none absolute -top-32 -right-32 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-violet-400/20 blur-3xl" />

        <Link to="/" className="relative flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/20">
            <img src="/favicon.svg" alt="" className="h-9 w-9" />
          </span>
          FlowPilot
        </Link>

        <div className="relative mx-auto w-full max-w-md py-10">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight xl:text-4xl">Know exactly what to fix on your website.</h2>
          <p className="mt-3 text-indigo-100">FlowPilot audits your site on a schedule and turns every report into clear, prioritised actions.</p>
          <ul className="mt-8 space-y-4">
            {FEATURES.map(({ icon: Icon, title: t, text }) => (
              <li key={t} className="flex gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-medium">{t}</p>
                  <p className="text-sm text-indigo-200">{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-10">
            <PreviewCard />
          </div>
        </div>

        <p className="relative text-xs text-indigo-200">© {new Date().getFullYear()} FlowPilot · Payments in Razorpay test mode</p>
      </aside>

      <main className="flex flex-col justify-center px-5 py-10 sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <Link to="/" className="mb-10 flex items-center gap-2.5 text-lg font-semibold tracking-tight lg:hidden">
            <img src="/favicon.svg" alt="" className="h-9 w-9" /> FlowPilot
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-slate-500">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-center text-sm text-slate-600">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
