import { afterEach, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthContext } from '../context/useAuth';
import OfflineStatus from '../components/OfflineStatus';

vi.mock('../services/offline', () => ({
  pendingWrites: async () => [], subscribeOffline: () => () => {},
  storage: vi.fn(), notifyOffline: vi.fn(),
}));
vi.mock('../services/sync', () => ({ syncRentals: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

test('suppresses the install offer until login, retaining the browser event for afterward', async () => {
  const user = userEvent.setup();
  const view = (token) => <AuthContext.Provider value={{ token }}><OfflineStatus /></AuthContext.Provider>;
  const { rerender } = render(view(null));
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = vi.fn().mockResolvedValue(undefined);
  act(() => window.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  expect(screen.queryByRole('button', { name: 'Install HaaS Hub' })).not.toBeInTheDocument();
  rerender(view('verified-session'));
  await user.click(screen.getByRole('button', { name: 'Install HaaS Hub' }));
  expect(event.prompt).toHaveBeenCalledTimes(1);
  rerender(view(null));
  expect(screen.queryByLabelText('App and sync status')).not.toBeInTheDocument();
});
