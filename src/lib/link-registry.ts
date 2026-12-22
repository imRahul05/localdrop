/** Live link codes, kept by the server in memory only. Holds connection ids, never secrets. */

export interface LinkSession {
  code: string;
  hostId: string;
  expiresAt: number;
  request: { id: string; joinerId: string } | null;
}

interface LinkRegistryOptions {
  ttlMs: number;
  generateCode: (isTaken: (code: string) => boolean) => string;
  /** The session is already removed when this runs. */
  onExpire: (session: LinkSession) => void;
  now?: () => number;
  /** Returns a function that cancels the timer. */
  schedule?: (run: () => void, delayMs: number) => () => void;
}

function scheduleTimeout(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
}

export function createLinkRegistry({
  ttlMs,
  generateCode,
  onExpire,
  now = Date.now,
  schedule = scheduleTimeout,
}: LinkRegistryOptions) {
  const sessions = new Map<string, LinkSession>();
  const cancelTimers = new Map<string, () => void>();

  function remove(session: LinkSession): void {
    if (sessions.get(session.code) !== session) return;
    sessions.delete(session.code);
    cancelTimers.get(session.code)?.();
    cancelTimers.delete(session.code);
  }

  function expire(session: LinkSession): void {
    if (sessions.get(session.code) !== session) return;
    remove(session);
    onExpire(session);
  }

  /** Expiry is also checked here, so a late timer never leaves a code usable. */
  function live(session: LinkSession | undefined): LinkSession | null {
    if (!session) return null;
    if (session.expiresAt > now()) return session;
    expire(session);
    return null;
  }

  return {
    /** The caller ends the host's previous session first. */
    create(hostId: string): LinkSession {
      const code = generateCode((candidate) => sessions.has(candidate));
      const session: LinkSession = {
        code,
        hostId,
        expiresAt: now() + ttlMs,
        request: null,
      };
      sessions.set(code, session);
      cancelTimers.set(code, schedule(() => expire(session), ttlMs));
      return session;
    },
    get: (code: string): LinkSession | null => live(sessions.get(code)),
    /** The session this connection hosts or is waiting to join. */
    findByMember(clientId: string): LinkSession | null {
      return live(
        Array.from(sessions.values()).find(
          (s) => s.hostId === clientId || s.request?.joinerId === clientId,
        ),
      );
    },
    remove,
    clear(): void {
      for (const session of Array.from(sessions.values())) remove(session);
    },
  };
}
