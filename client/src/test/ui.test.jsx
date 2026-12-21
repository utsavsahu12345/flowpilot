import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmptyState, ErrorState, Toggle, ScoreRing } from '../components/ui.jsx';
import { validatePassword } from '../pages/Signup.jsx';
import { intervalLabel, timeAgo } from '../lib/format.js';

describe('ui states', () => {
  it('error state shows the message and retries', async () => {
    const onRetry = vi.fn();
    render(<ErrorState error={new Error('boom')} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('empty state renders its call to action', () => {
    render(<EmptyState title="No websites yet" action={<button>Add</button>} />);
    expect(screen.getByText('No websites yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('toggle is an accessible switch', async () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Resume site" />);
    const sw = screen.getByRole('switch', { name: 'Resume site' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('score ring exposes its value to screen readers', () => {
    render(<ScoreRing score={82} label="seo" />);
    expect(screen.getByRole('img', { name: 'seo: 82 out of 100' })).toBeInTheDocument();
  });
});

describe('helpers', () => {
  it('validates passwords like the server', () => {
    expect(validatePassword('short1')).toBeTruthy();
    expect(validatePassword('longenough')).toMatch(/number/);
    expect(validatePassword('longenough1')).toBeNull();
  });
  it('formats intervals and relative times', () => {
    expect(intervalLabel(60)).toBe('Hourly');
    expect(timeAgo(new Date(Date.now() - 2 * 3600 * 1000))).toBe('2 hours ago');
  });
});
