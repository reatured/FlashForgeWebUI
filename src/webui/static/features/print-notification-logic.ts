/** @fileoverview Pure terminal-state notification rules for print jobs. */

export interface PrintNotification {
  title: string;
  body: string;
  type: 'success' | 'error' | 'info';
}

/** Return a one-shot notification for a terminal printer state transition. */
export function getTerminalNotification(
  previousState: string | null,
  currentState: string,
  jobName: string
): PrintNotification | null {
  if (previousState === null || previousState === currentState) {
    return null;
  }

  const job = jobName || 'Current job';

  if (currentState === 'Completed') {
    return { title: 'Print complete', body: `“${job}” finished.`, type: 'success' };
  }
  if (currentState === 'Error') {
    return { title: 'Print failed', body: `“${job}” stopped with an error.`, type: 'error' };
  }
  if (currentState === 'Cancelled') {
    return { title: 'Print cancelled', body: `“${job}” was cancelled.`, type: 'info' };
  }

  return null;
}
