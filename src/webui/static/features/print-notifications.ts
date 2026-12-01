/** @fileoverview Print completion, failure, and cancellation notifications. */

import type { PrinterStatus } from '../app.js';
import { $, showElement, showToast } from '../shared/dom.js';
import { getTerminalNotification } from './print-notification-logic.js';

const DESKTOP_NOTIFICATIONS_KEY = 'ff-desktop-notifications';

let lastContextId: string | null = null;
let lastState: string | null = null;
let lastJobName = '';

function desktopNotificationsEnabled(): boolean {
  return localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY) === 'true';
}

function setPrinterMessage(text: string): void {
  const row = $('printer-message-row');
  const message = $('printer-message');
  if (!row || !message) {
    return;
  }

  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  message.textContent = `${text} · ${time}`;
  showElement('printer-message-row');
  row.classList.remove('hidden');
}

function sendNotification(title: string, body: string, type: 'success' | 'error' | 'info'): void {
  showToast(`${title} — ${body}`, type);
  setPrinterMessage(`${title} — ${body}`);

  if (!desktopNotificationsEnabled() || typeof Notification === 'undefined') {
    return;
  }

  if (Notification.permission !== 'granted') {
    return;
  }

  try {
    new Notification(title, { body, tag: 'flashforge-print-status' });
  } catch (error) {
    console.warn('[PrintNotifications] Desktop notification failed:', error);
  }
}

/**
 * Watch printer state transitions and surface terminal states once.
 * The first status after load or a printer switch only establishes a baseline.
 */
export function handlePrinterStatusForNotifications(
  status: PrinterStatus,
  contextId: string | null
): void {
  if (contextId !== lastContextId) {
    lastContextId = contextId;
    lastState = null;
    lastJobName = '';
  }

  if (status.jobName?.trim()) {
    lastJobName = status.jobName.trim();
  }

  const currentState = status.printerState || 'Unknown';
  const notification = getTerminalNotification(lastState, currentState, lastJobName);

  if (notification) {
    sendNotification(notification.title, notification.body, notification.type);
  }

  lastState = currentState;
}

function updateNotificationHint(): void {
  const hint = $('notification-permission-hint');
  if (!hint) {
    return;
  }

  if (typeof Notification === 'undefined') {
    hint.textContent = 'This browser does not support desktop notifications.';
    return;
  }

  if (Notification.permission === 'denied') {
    hint.textContent = 'Notifications are blocked in your browser settings.';
  } else if (Notification.permission === 'granted') {
    hint.textContent = desktopNotificationsEnabled()
      ? 'Desktop notifications are enabled.'
      : 'Browser permission is granted; turn on the checkbox to use it.';
  } else {
    hint.textContent = 'Click “Enable in Browser” to allow desktop notifications.';
  }
}

async function enableDesktopNotifications(): Promise<boolean> {
  if (typeof Notification === 'undefined') {
    showToast('Desktop notifications are not supported by this browser', 'error');
    return false;
  }

  if (Notification.permission === 'denied') {
    showToast('Notifications are blocked in your browser settings', 'error');
    updateNotificationHint();
    return false;
  }

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();

  if (permission !== 'granted') {
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'false');
    const toggle = $('desktop-notifications-toggle') as HTMLInputElement | null;
    if (toggle) toggle.checked = false;
    showToast('Desktop notifications were not enabled', 'error');
    updateNotificationHint();
    return false;
  }

  localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'true');
  const toggle = $('desktop-notifications-toggle') as HTMLInputElement | null;
  if (toggle) toggle.checked = true;
  showToast('Desktop notifications enabled', 'success');
  updateNotificationHint();
  return true;
}

export function setupPrintNotificationSettings(): void {
  const toggle = $('desktop-notifications-toggle') as HTMLInputElement | null;
  const enableButton = $('enable-notifications-btn') as HTMLButtonElement | null;
  const testButton = $('test-notification-btn') as HTMLButtonElement | null;

  if (toggle) {
    toggle.checked = desktopNotificationsEnabled();
    toggle.addEventListener('change', () => {
      if (!toggle.checked) {
        localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'false');
        updateNotificationHint();
        return;
      }
      void enableDesktopNotifications();
    });
  }

  enableButton?.addEventListener('click', () => {
    void enableDesktopNotifications();
  });

  testButton?.addEventListener('click', () => {
    sendNotification('Test notification', 'Print notifications are working.', 'info');
  });

  updateNotificationHint();
}
