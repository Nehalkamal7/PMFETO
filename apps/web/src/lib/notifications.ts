/**
 * Safe desktop notification helper.
 * Uses native Tauri v2 notification plugin when running inside the desktop shell,
 * and silently falls back to the browser Notification API when permission is granted.
 */
export async function sendDesktopNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  const isTauriRuntime = '__TAURI_INTERNALS__' in window;
  if (isTauriRuntime) {
    try {
      const mod = await import('@tauri-apps/plugin-notification');
      let granted = await mod.isPermissionGranted();
      if (!granted) {
        const perm = await mod.requestPermission();
        granted = perm === 'granted';
      }
      if (granted) {
        mod.sendNotification({ title, body });
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
      return true;
    }
  } catch {
    // Ignore browser notification errors
  }
  return false;
}

/**
 * Determine if `now` falls inside the user's configured work_days and working hours
 * in their configured IANA timezone.
 */
export function isWithinWorkingHours(
  timezone: string,
  workDays: number[],
  startTime: string,
  endTime: string,
  now: Date = new Date()
): boolean {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const dayIndex = dayMap[weekdayStr] ?? now.getUTCDay();
    if (!workDays.includes(dayIndex)) return false;

    const toMinutes = (hhmm: string, fallback: number) => {
      const [h, m] = (hhmm || '').split(':').map((v) => Number.parseInt(v, 10));
      if (Number.isNaN(h)) return fallback;
      return h * 60 + (Number.isNaN(m) ? 0 : m);
    };

    const currentMin = hour * 60 + minute;
    const startMin = toMinutes(startTime, 9 * 60);
    const endMin = toMinutes(endTime, 17 * 60);
    return currentMin >= startMin && currentMin <= endMin;
  } catch {
    return false;
  }
}

export function getTodayDateInTimezone(timezone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
