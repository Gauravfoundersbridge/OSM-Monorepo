import { UserLocationScope } from '../access/entities/user-location-scope.entity';
import { deviceStatus } from './devices/devices.service';
import { usableAtDevice } from './floor-auth.service';
import { isWeakPin } from './users/floor-users';

describe('usableAtDevice (D7: floor role counts only at its one warehouse)', () => {
  const row = (roleCode: string, locationId: string | null) =>
    ({ roleCode, locationId }) as UserLocationScope;
  it('keeps rows for this warehouse and all-location rows of non-floor roles', () => {
    const here = row('floor', 'BLR');
    const admin = row('admin', null);
    const rows = [here, row('floor', null), admin, row('qc', 'DEL')];
    expect(usableAtDevice(rows, 'BLR')).toEqual([here, admin]);
  });
});

const NOW = new Date('2026-12-13T10:00:00Z');
const daysAgo = (d: number): Date => new Date(NOW.getTime() - d * 86_400_000);
const minutesAgo = (m: number): Date => new Date(NOW.getTime() - m * 60_000);

describe('deviceStatus', () => {
  it('shows revoked first, then pending registration', () => {
    expect(deviceStatus({ revokedAt: NOW, tokenRotatedAt: NOW, lastSeenAt: NOW }, NOW)).toBe(
      'revoked',
    );
    expect(deviceStatus({ revokedAt: null, tokenRotatedAt: null, lastSeenAt: null }, NOW)).toBe(
      'pending_registration',
    );
  });

  it('flags tokens expired after 90 days and expiring in the last 14', () => {
    expect(
      deviceStatus({ revokedAt: null, tokenRotatedAt: daysAgo(90), lastSeenAt: NOW }, NOW),
    ).toBe('token_expired');
    expect(
      deviceStatus({ revokedAt: null, tokenRotatedAt: daysAgo(80), lastSeenAt: NOW }, NOW),
    ).toBe('token_expiring');
  });

  it('is online when seen in the last 15 minutes, otherwise offline', () => {
    const fresh = daysAgo(1);
    expect(
      deviceStatus({ revokedAt: null, tokenRotatedAt: fresh, lastSeenAt: minutesAgo(5) }, NOW),
    ).toBe('online');
    expect(
      deviceStatus({ revokedAt: null, tokenRotatedAt: fresh, lastSeenAt: minutesAgo(20) }, NOW),
    ).toBe('offline');
    expect(deviceStatus({ revokedAt: null, tokenRotatedAt: fresh, lastSeenAt: null }, NOW)).toBe(
      'offline',
    );
  });
});

describe('isWeakPin', () => {
  it.each(['1111', '000000', '1234', '3456', '987654', '4321'])('rejects %s', (pin) => {
    expect(isWeakPin(pin)).toBe(true);
  });
  it.each(['4821', '1357', '20481', '112233'])('accepts %s', (pin) => {
    expect(isWeakPin(pin)).toBe(false);
  });
});
