export interface SequencedMessage {
  id: string;
  seq: number;
  createdAt: string;
}

/**
 * Merges incoming messages into an existing message list without duplicates,
 * preserving strict ascending sequence order.
 */
export function mergeMessagesBySeq<T extends SequencedMessage>(
  existing: T[],
  incoming: T[],
): T[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, T>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    byId.set(msg.id, msg);
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (a.seq !== b.seq) return a.seq - b.seq;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Computes the adaptive polling delay (ms) for foreground/background chat sync.
 * - Active conversation (<45s since last send/receive): 1.2s
 * - Quiet open conversation (45s–120s): 3s
 * - Idle open conversation (>120s): 6s
 * - Closed widget / background badge: 20s
 * - Network error: exponential backoff up to 30s
 */
export function computeAdaptiveChatPollDelayMs(input: {
  isOpen: boolean;
  lastActivityMs: number;
  consecutiveErrors: number;
  nowMs?: number;
}): number {
  if (input.consecutiveErrors > 0) {
    return Math.min(30_000, 1500 * Math.pow(2, input.consecutiveErrors - 1));
  }
  if (!input.isOpen) {
    return 20_000;
  }
  const now = input.nowMs ?? Date.now();
  const idleMs = Math.max(0, now - input.lastActivityMs);
  if (idleMs <= 45_000) return 1200;
  if (idleMs <= 120_000) return 3000;
  return 6000;
}

export const SUPPORT_BROADCAST_CHANNEL = "photocopy115:support-sync";
export const COUNTER_SUPPORT_EVENT = "counter-support-updated";
export const NEAR_BOTTOM_THRESHOLD_PX = 80;

export function generateClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
