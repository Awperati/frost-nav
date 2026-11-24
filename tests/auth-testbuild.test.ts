import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
const { addHeader } = vi.hoisted(() => ({ addHeader: vi.fn(() => 'id') }));
vi.mock('@maplibre/maplibre-react-native', () => ({ TransformRequestManager: { addHeader, removeHeader: () => {} } }));
vi.mock('../src/config', () => ({ config: { auth: 'http://t/auth', base: 'http://t' }, TEST_BACKEND: 'http://t', TEST_TOKEN: 'frostnav-test-token-for-this-test' }));
import { authHeader, loadSession } from '../src/auth';

describe('a test build (fake backend flag set)', () => {
  it('is signed in with the fixed test token from the start, no login screen and no stored login', async () => {
    const s = await loadSession();
    expect(s?.token).toBe('frostnav-test-token-for-this-test'); expect(s!.expiresAt).toBeGreaterThan(Date.now() + 20 * 86_400_000);
    expect(authHeader()).toEqual({ authorization: 'Bearer frostnav-test-token-for-this-test' });
    expect(addHeader).toHaveBeenCalledWith(expect.objectContaining({ value: 'Bearer frostnav-test-token-for-this-test' })); // tile requests carry it too
  });
});
