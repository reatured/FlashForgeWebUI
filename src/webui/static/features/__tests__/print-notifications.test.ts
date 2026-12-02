import { describe, expect, it } from '@jest/globals';
import { getTerminalNotification } from '../print-notification-logic';

describe('getTerminalNotification', () => {
  it('notifies when a print completes', () => {
    expect(getTerminalNotification('Printing', 'Completed', 'benchy.gcode')).toEqual({
      title: 'Print complete',
      body: '“benchy.gcode” finished.',
      type: 'success',
    });
  });

  it('notifies when a print fails', () => {
    expect(getTerminalNotification('Printing', 'Error', 'benchy.gcode')).toEqual({
      title: 'Print failed',
      body: '“benchy.gcode” stopped with an error.',
      type: 'error',
    });
  });

  it('notifies when a print is cancelled', () => {
    expect(getTerminalNotification('Paused', 'Cancelled', 'benchy.gcode')).toEqual({
      title: 'Print cancelled',
      body: '“benchy.gcode” was cancelled.',
      type: 'info',
    });
  });

  it('does not notify on the baseline status or a repeated state', () => {
    expect(getTerminalNotification(null, 'Completed', 'benchy.gcode')).toBeNull();
    expect(getTerminalNotification('Completed', 'Completed', 'benchy.gcode')).toBeNull();
  });

  it('falls back to a generic job name', () => {
    expect(getTerminalNotification('Printing', 'Completed', '')).toEqual({
      title: 'Print complete',
      body: '“Current job” finished.',
      type: 'success',
    });
  });
});
