import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Text input with a leading icon. */
export function IconInput({ icon: Icon, className = '', ...props }) {
  return (
    <div className="relative">
      {Icon && <Icon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />}
      <input className={`input h-11 ${Icon ? 'pl-10' : ''} ${className}`} {...props} />
    </div>
  );
}

/** Password input with a leading icon and a show/hide toggle. */
export function PasswordInput({ icon: Icon, ...props }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      {Icon && <Icon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />}
      <input className={`input h-11 pr-11 ${Icon ? 'pl-10' : ''}`} type={visible ? 'text' : 'password'} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}
