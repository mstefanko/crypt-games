export type DiagnosticFields = Record<string, string | number | boolean | null>;
export interface DiagnosticEvent { kind: string; at: number; fields: DiagnosticFields }

/** Opt-in event storage shared by game-specific diagnostic captures. */
export function createDiagnosticRecorder(options: {
  enabled: boolean;
  maxEvents?: number;
  now?: () => number;
}) {
  const { enabled, maxEvents, now = () => performance.now() } = options;
  const capacity = maxEvents !== undefined && Number.isFinite(maxEvents) && maxEvents >= 1
    ? Math.min(100_000, Math.floor(maxEvents)) : 12_000;
  const events: DiagnosticEvent[] = [];
  let cursor = 0;
  let dropped = 0;

  return {
    enabled,
    record(kind: string, fields: DiagnosticFields = {}, at?: number) {
      if (!enabled) return;
      const timestamp = at ?? now();
      if (!Number.isFinite(timestamp)) return;
      const event = { kind, at: timestamp, fields: { ...fields } };
      if (events.length < capacity) {
        events.push(event);
      } else {
        events[cursor] = event;
        cursor = (cursor + 1) % capacity;
        dropped++;
      }
    },
    snapshot() {
      return {
        dropped,
        events: [...events.slice(cursor), ...events.slice(0, cursor)].map(event => ({
          ...event,
          fields: { ...event.fields },
        })),
      };
    },
  };
}
