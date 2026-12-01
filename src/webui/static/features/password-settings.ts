/** @fileoverview WebUI password change form in Settings. */

import { apiRequest } from '../core/Transport.js';
import { $, showToast } from '../shared/dom.js';

interface PasswordChangeResponse {
  success: boolean;
  error?: string;
  message?: string;
}

function readValue(id: string): string {
  return ($(id) as HTMLInputElement | null)?.value ?? '';
}

async function changePassword(): Promise<void> {
  const currentPassword = readValue('webui-current-password');
  const newPassword = readValue('webui-new-password');
  const confirmPassword = readValue('webui-confirm-password');
  const button = $('webui-change-password-btn') as HTMLButtonElement | null;

  if (newPassword.length < 4) {
    showToast('New password must be at least 4 characters', 'error');
    return;
  }

  if (newPassword !== confirmPassword) {
    showToast('New passwords do not match', 'error');
    return;
  }

  if (button) {
    button.disabled = true;
  }

  try {
    const result = await apiRequest<PasswordChangeResponse>('/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });

    if (!result.success) {
      showToast(result.error || 'Failed to update password', 'error');
      return;
    }

    showToast(result.message || 'Password updated', 'success');
    localStorage.removeItem('webui-token');
    sessionStorage.removeItem('webui-token');
    window.setTimeout(() => window.location.reload(), 600);
  } catch (error) {
    console.error('Password change error:', error);
    showToast('Failed to update password', 'error');
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

export function setupPasswordSettings(): void {
  $('webui-change-password-btn')?.addEventListener('click', () => void changePassword());
}
