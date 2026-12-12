import { describe, expect, it, vi } from 'vitest';
import { createDiagnosticRecorder } from './diagnostics';

describe('diagnostic recorder', () => {
  it('retains detached fields in chronological recording order and counts overwrites', () => {
    const recorder = createDiagnosticRecorder({ enabled: true, maxEvents: 2 });
    recorder.record('resources', {}, 10);
    const viewport = { width: 800 };
    recorder.record('viewport', viewport, 9);
    recorder.record('sample', { ageMs: 20 }, 11);
    recorder.record('invalid', {}, Infinity);
    viewport.width = 1;

    const result = recorder.snapshot();
    expect(result).toEqual({ dropped: 1, events: [
      { kind: 'viewport', at: 9, fields: { width: 800 } },
      { kind: 'sample', at: 11, fields: { ageMs: 20 } },
    ] });
    result.events[0]!.fields.width = 2;
    expect(recorder.snapshot().events[0]!.fields.width).toBe(800);
  });

  it('reads the clock only when recording an enabled event without a timestamp', () => {
    const now = vi.fn(() => 12);
    const disabled = createDiagnosticRecorder({ enabled: false, now });
    disabled.record('input-failure');
    expect(disabled.snapshot()).toEqual({ dropped: 0, events: [] });
    const enabled = createDiagnosticRecorder({ enabled: true, now });
    enabled.record('input-failure', {}, 9);
    expect(now).not.toHaveBeenCalled();
    enabled.record('input-failure');
    expect(now).toHaveBeenCalledOnce();
    expect(enabled.snapshot().events.map(event => event.at)).toEqual([9, 12]);
  });
});
