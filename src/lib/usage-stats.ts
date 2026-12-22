export interface UsageStatsCollector {
  recordDeviceSeen: (deviceKey: string, os: string, liveDevices: number) => void;
  recordLiveCount: (liveDevices: number) => void;
  recordKeyCreated: () => void;
  recordCallStarted: () => void;
  recordTransferCompleted: () => void;
  flush: () => Promise<void>;
  stop: () => Promise<void>;
}

interface RedisConfig {
  url: string;
  token: string;
}

interface RedisCommandResult {
  result: string | number | string[] | null;
}

const FLUSH_INTERVAL_MS = 60_000;
const DAY_KEY_TTL_SECONDS = 90 * 24 * 60 * 60;
const LIVE_KEY_TTL_SECONDS = 120;

const KNOWN_OS_LABELS: Record<string, string> = {
  ios: 'iOS',
  ipados: 'iPadOS',
  android: 'Android',
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
};

function getRedisConfig(): RedisConfig | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() ??
    process.env.KV_REST_API_URL?.trim();
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ??
    process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeOsLabel(rawOs: string): string {
  const key = rawOs.trim().toLowerCase();
  return KNOWN_OS_LABELS[key] ?? 'Other';
}

async function runRedisPipeline(
  config: RedisConfig,
  commands: (string | number)[][],
): Promise<RedisCommandResult[] | null> {
  try {
    const response = await fetch(`${config.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as RedisCommandResult[];
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

export function createUsageStatsCollector(): UsageStatsCollector {
  let activeDay = getTodayDateKey();
  const seenToday = new Set<string>();
  const osPending = new Map<string, number>();

  let pendingSessions = 0;
  let pendingKeys = 0;
  let pendingCalls = 0;
  let pendingTransfers = 0;
  let currentLive = 0;
  let peakLiveToday = 0;
  let lastFlushedLive = -1;
  let isFlushing = false;

  function rolloverDayIfNeeded(): void {
    const today = getTodayDateKey();
    if (today !== activeDay) {
      activeDay = today;
      seenToday.clear();
      peakLiveToday = currentLive;
    }
  }

  function recordLiveCount(liveDevices: number): void {
    rolloverDayIfNeeded();
    currentLive = Math.max(0, liveDevices);
    if (currentLive > peakLiveToday) {
      peakLiveToday = currentLive;
    }
  }

  function recordDeviceSeen(
    deviceKey: string,
    os: string,
    liveDevices: number,
  ): void {
    rolloverDayIfNeeded();
    recordLiveCount(liveDevices);
    if (!deviceKey) return;
    if (seenToday.has(deviceKey)) return;

    seenToday.add(deviceKey);
    pendingSessions += 1;
    const label = normalizeOsLabel(os);
    osPending.set(label, (osPending.get(label) ?? 0) + 1);
  }

  function recordKeyCreated(): void {
    rolloverDayIfNeeded();
    pendingKeys += 1;
  }

  function recordCallStarted(): void {
    rolloverDayIfNeeded();
    pendingCalls += 1;
  }

  function recordTransferCompleted(): void {
    rolloverDayIfNeeded();
    pendingTransfers += 1;
  }

  async function flush(): Promise<void> {
    const config = getRedisConfig();
    if (!config || isFlushing) return;

    rolloverDayIfNeeded();
    const hasCounterWork =
      pendingSessions > 0 ||
      pendingKeys > 0 ||
      pendingCalls > 0 ||
      pendingTransfers > 0 ||
      osPending.size > 0;
    const shouldWriteLive = currentLive > 0 || currentLive !== lastFlushedLive;

    if (!hasCounterWork && !shouldWriteLive) return;

    isFlushing = true;
    const day = activeDay;

    const sessions = pendingSessions;
    const keys = pendingKeys;
    const calls = pendingCalls;
    const transfers = pendingTransfers;
    const live = currentLive;
    const peak = peakLiveToday;
    const osBatch = Array.from(osPending.entries());

    pendingSessions = 0;
    pendingKeys = 0;
    pendingCalls = 0;
    pendingTransfers = 0;
    osPending.clear();

    const commands: (string | number)[][] = [];

    if (sessions > 0) {
      commands.push(['INCRBY', 'rhl:localdrop:total:sessions', sessions]);
      commands.push(['INCRBY', `rhl:localdrop:day:${day}:sessions`, sessions]);
      commands.push([
        'EXPIRE',
        `rhl:localdrop:day:${day}:sessions`,
        DAY_KEY_TTL_SECONDS,
      ]);
    }

    if (keys > 0) {
      commands.push(['INCRBY', 'rhl:localdrop:total:keys', keys]);
      commands.push(['INCRBY', `rhl:localdrop:day:${day}:keys`, keys]);
      commands.push([
        'EXPIRE',
        `rhl:localdrop:day:${day}:keys`,
        DAY_KEY_TTL_SECONDS,
      ]);
    }

    if (calls > 0) {
      commands.push(['INCRBY', 'rhl:localdrop:total:calls', calls]);
      commands.push(['INCRBY', `rhl:localdrop:day:${day}:calls`, calls]);
      commands.push([
        'EXPIRE',
        `rhl:localdrop:day:${day}:calls`,
        DAY_KEY_TTL_SECONDS,
      ]);
    }

    if (transfers > 0) {
      commands.push(['INCRBY', 'rhl:localdrop:total:transfers', transfers]);
      commands.push(['INCRBY', `rhl:localdrop:day:${day}:transfers`, transfers]);
      commands.push([
        'EXPIRE',
        `rhl:localdrop:day:${day}:transfers`,
        DAY_KEY_TTL_SECONDS,
      ]);
    }

    for (const [osLabel, count] of osBatch) {
      commands.push(['HINCRBY', 'rhl:localdrop:os', osLabel, count]);
    }

    commands.push([
      'SET',
      'rhl:localdrop:live',
      live,
      'EX',
      LIVE_KEY_TTL_SECONDS,
    ]);

    if (peak > 0) {
      commands.push(['GET', 'rhl:localdrop:peak']);
      commands.push(['GET', `rhl:localdrop:day:${day}:peak`]);
    }

    const res = await runRedisPipeline(config, commands);
    if (res) {
      lastFlushedLive = live;
      if (peak > 0 && res.length >= 2) {
        const storedAllPeak = Number.parseInt(
          String(res[res.length - 2]?.result ?? '0'),
          10,
        );
        const storedDayPeak = Number.parseInt(
          String(res[res.length - 1]?.result ?? '0'),
          10,
        );
        const peakUpdates: (string | number)[][] = [];
        if (!Number.isFinite(storedAllPeak) || peak > storedAllPeak) {
          peakUpdates.push(['SET', 'rhl:localdrop:peak', peak]);
        }
        if (!Number.isFinite(storedDayPeak) || peak > storedDayPeak) {
          peakUpdates.push([
            'SET',
            `rhl:localdrop:day:${day}:peak`,
            peak,
            'EX',
            DAY_KEY_TTL_SECONDS,
          ]);
        }
        if (peakUpdates.length > 0) {
          await runRedisPipeline(config, peakUpdates);
        }
      }
    } else {
      // Restore unsent counters if Redis was temporarily unreachable
      pendingSessions += sessions;
      pendingKeys += keys;
      pendingCalls += calls;
      pendingTransfers += transfers;
      for (const [osLabel, count] of osBatch) {
        osPending.set(osLabel, (osPending.get(osLabel) ?? 0) + count);
      }
    }

    isFlushing = false;
  }

  const flushTimer = setInterval(() => {
    void flush();
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }

  return {
    recordDeviceSeen,
    recordLiveCount,
    recordKeyCreated,
    recordCallStarted,
    recordTransferCompleted,
    flush,
    async stop(): Promise<void> {
      clearInterval(flushTimer);
      await flush();
    },
  };
}
