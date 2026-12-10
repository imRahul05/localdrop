import type { IceServerConfig } from '../types/signaling';

export type TurnProviderName = 'none' | 'metered' | 'cloudflare';

interface TurnAdapter {
  name: TurnProviderName;
  getIceServers: () => Promise<IceServerConfig[]>;
}

interface CloudflareIceResponse {
  iceServers?: IceServerConfig[];
}

const BASE_STUN_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let cachedCloudflareServers: IceServerConfig[] | null = null;
let cachedCloudflareExpiresAt = 0;

function parseTurnUrls(): string[] {
  const multi = process.env.TURN_URLS?.trim();
  if (multi) {
    return multi
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  const single = process.env.TURN_URL?.trim();
  return single ? [single] : [];
}

const meteredAdapter: TurnAdapter = {
  name: 'metered',
  getIceServers: async (): Promise<IceServerConfig[]> => {
    const servers: IceServerConfig[] = [
      { urls: 'stun:stun.relay.metered.ca:80' },
      ...BASE_STUN_SERVERS,
    ];
    const urls = parseTurnUrls();
    const username = process.env.TURN_USERNAME?.trim();
    const credential = process.env.TURN_CREDENTIAL?.trim();

    for (const url of urls) {
      servers.push({
        urls: url,
        username: username || undefined,
        credential: credential || undefined,
      });
    }
    return servers;
  },
};

const cloudflareAdapter: TurnAdapter = {
  name: 'cloudflare',
  getIceServers: async (): Promise<IceServerConfig[]> => {
    const keyId = process.env.CF_TURN_KEY_ID?.trim();
    const apiToken = process.env.CF_TURN_API_TOKEN?.trim();
    if (!keyId || !apiToken) {
      return BASE_STUN_SERVERS;
    }

    const now = Date.now();
    if (cachedCloudflareServers && now < cachedCloudflareExpiresAt) {
      return cachedCloudflareServers;
    }

    try {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 86_400 }),
        },
      );

      if (!response.ok) {
        return BASE_STUN_SERVERS;
      }

      const data = (await response.json()) as CloudflareIceResponse;
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        cachedCloudflareServers = [...BASE_STUN_SERVERS, ...data.iceServers];
        cachedCloudflareExpiresAt = now + 12 * 60 * 60 * 1000;
        return cachedCloudflareServers;
      }
    } catch {
      return BASE_STUN_SERVERS;
    }

    return BASE_STUN_SERVERS;
  },
};

const noneAdapter: TurnAdapter = {
  name: 'none',
  getIceServers: async (): Promise<IceServerConfig[]> => BASE_STUN_SERVERS,
};

const ADAPTER_MAP: Record<TurnProviderName, TurnAdapter> = {
  none: noneAdapter,
  metered: meteredAdapter,
  cloudflare: cloudflareAdapter,
};

export function resolveTurnProviderName(): TurnProviderName {
  const explicit = process.env.TURN_PROVIDER?.trim().toLowerCase();
  if (explicit === 'metered' || explicit === 'cloudflare' || explicit === 'none') {
    return explicit;
  }
  if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
    return 'cloudflare';
  }
  if (process.env.TURN_URLS || process.env.TURN_URL) {
    return 'metered';
  }
  return 'none';
}

export async function resolveIceServers(): Promise<IceServerConfig[]> {
  const provider = resolveTurnProviderName();
  return ADAPTER_MAP[provider].getIceServers();
}
