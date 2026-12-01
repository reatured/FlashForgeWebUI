/**
 * @fileoverview Camera streaming helpers for the WebUI client using go2rtc.
 *
 * Unified camera streaming uses go2rtc as the streaming gateway. All camera
 * types (MJPEG and RTSP) are handled through go2rtc, which provides
 * WebRTC/MSE/MJPEG fallback for browser playback.
 */

import type { CameraProxyConfigResponse } from '../app.js';
import { state } from '../core/AppState.js';
import { apiRequest } from '../core/Transport.js';
import { $, hideElement, showElement } from '../shared/dom.js';

interface VideoRTCElement extends HTMLElement {
  src: string;
  mode: string;
  media: string;
}

let videoRtcElement: VideoRTCElement | null = null;
let showFpsOverlay = false;
let streamRequestId = 0;
let cameraPaused = false;
let freezeFrame: HTMLImageElement | null = null;

export function setupCameraEventHandlers(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#camera-dialog');
  const view = $('camera-dialog-view');
  const stream = $('camera-dialog-stream');
  if (!dialog || !view || !stream) return;
  let enteredFullscreen = false;

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-camera-expand]')) {
      return;
    }
    if (dialog.open) return;
    dialog.showModal();
    if (videoRtcElement) {
      stream.appendChild(videoRtcElement);
    }
    // The dialog already fills the viewport when browser fullscreen is unavailable.
    void view.requestFullscreen?.().catch(() => {});
  });

  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-camera-play-toggle]')) {
      setCameraPaused(!cameraPaused);
    }
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement === view) {
      enteredFullscreen = true;
    } else if (enteredFullscreen) {
      enteredFullscreen = false;
      if (dialog.open) dialog.close();
    }
  });

  dialog.addEventListener('close', () => {
    const container = $('camera-container');
    if (container && videoRtcElement?.parentElement === stream) {
      container.appendChild(videoRtcElement);
    }
    if (document.fullscreenElement === view) {
      void document.exitFullscreen().catch(() => {});
    }
  });
}

function updateCameraPlaybackButtons(): void {
  document.querySelectorAll<HTMLElement>('[data-camera-play-toggle]').forEach((button) => {
    button.textContent = cameraPaused ? 'Play' : 'Pause';
    button.setAttribute('aria-label', cameraPaused ? 'Play camera' : 'Pause camera');
  });
}

function setCameraPaused(paused: boolean): void {
  if (!videoRtcElement) {
    return;
  }

  const video = videoRtcElement.querySelector('video');
  if (!video) {
    return;
  }

  cameraPaused = paused;

  if (paused) {
    // MJPEG is a poster-frame stream, so freeze the last frame visibly.
    // WebRTC/MSE keep their own last frame when paused.
    if (video.poster && !video.srcObject) {
      if (!freezeFrame) {
        freezeFrame = document.createElement('img');
        freezeFrame.className = 'camera-freeze-frame';
        freezeFrame.alt = '';
        freezeFrame.src = video.poster;
        videoRtcElement.appendChild(freezeFrame);
      }
      video.style.visibility = 'hidden';
    }
    video.pause();
  } else {
    freezeFrame?.remove();
    freezeFrame = null;
    video.style.visibility = '';
    void video.play().catch(() => {});
  }

  updateCameraPlaybackButtons();
}

function applyCameraAspect(width: number, height: number): void {
  if (!width || !height) {
    return;
  }

  const ratio = `${width} / ${height}`;
  for (const id of ['camera-container', 'camera-dialog-stream']) {
    document.getElementById(id)?.style.setProperty('--camera-aspect-ratio', ratio);
  }
}

function attachCameraMediaListeners(element: HTMLElement): void {
  const video = element.querySelector('video');
  if (!video) {
    return;
  }

  const applyFromVideo = (): void => applyCameraAspect(video.videoWidth, video.videoHeight);
  video.addEventListener('loadedmetadata', applyFromVideo);

  // MJPEG updates `poster` instead of emitting metadata. Read the first poster
  // frame so the camera card matches the source aspect ratio.
  const posterTimer = window.setInterval(() => {
    if (video.videoWidth && video.videoHeight) {
      applyFromVideo();
      window.clearInterval(posterTimer);
      return;
    }
    if (video.poster) {
      const frame = new Image();
      frame.onload = () => {
        applyCameraAspect(frame.naturalWidth, frame.naturalHeight);
        window.clearInterval(posterTimer);
      };
      frame.src = video.poster;
    }
  }, 1000);
  window.setTimeout(() => window.clearInterval(posterTimer), 15000);
}

function updateFpsDisplay(): void {
  const overlay = $('camera-fps-overlay');
  if (!overlay) {
    return;
  }

  if (!showFpsOverlay) {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');
  overlay.textContent = videoRtcElement ? 'Streaming' : 'Offline';
}

function destroyVideoRtcPlayer(): void {
  freezeFrame?.remove();
  freezeFrame = null;
  cameraPaused = false;

  if (videoRtcElement) {
    try {
      videoRtcElement.remove();
    } catch (error) {
      console.warn('[Camera] Failed to destroy video-rtc player:', error);
    } finally {
      videoRtcElement = null;
    }
  }

  updateCameraPlaybackButtons();
}

export function teardownCameraStreamElements(): void {
  streamRequestId++;
  showFpsOverlay = false;
  destroyVideoRtcPlayer();
  document.querySelector<HTMLDialogElement>('#camera-dialog[open]')?.close();

  const placeholder = $('camera-placeholder');
  if (placeholder) {
    placeholder.textContent = 'Camera offline';
  }
  showElement('camera-placeholder');

  updateFpsDisplay();
}

function createVideoRtcElement(wsUrl: string, mode: string): VideoRTCElement {
  const element = document.createElement('video-rtc') as VideoRTCElement;

  element.src = wsUrl;
  element.mode = mode;
  element.media = 'video';

  element.style.width = '100%';
  element.style.height = '100%';
  element.style.objectFit = 'contain';
  element.style.display = 'block';

  return element;
}

export async function loadCameraStream(): Promise<void> {
  const cameraPlaceholder = $('camera-placeholder');
  const cameraContainer = $('camera-container');

  if (!cameraPlaceholder || !cameraContainer) {
    console.error('[Camera] Required DOM elements not found');
    return;
  }

  if (state.authRequired && !state.authToken) {
    console.warn('[Camera] Skipping stream load due to missing auth token');
    teardownCameraStreamElements();
    return;
  }

  const requestId = ++streamRequestId;
  try {
    const config = await apiRequest<CameraProxyConfigResponse>('/api/camera/proxy-config');
    if (requestId !== streamRequestId || !cameraContainer.isConnected) return;

    if (!config.success) {
      throw new Error(config.error || 'Failed to get camera configuration');
    }

    if (!config.wsUrl) {
      throw new Error('No WebSocket URL provided for camera stream');
    }

    destroyVideoRtcPlayer();
    hideElement('camera-placeholder');

    showFpsOverlay = config.showCameraFps ?? false;

    // Append auth token for the WebUI camera proxy; video-rtc resolves the
    // relative path against the page origin (ws:// or wss:// as appropriate)
    const wsUrl = state.authToken
      ? `${config.wsUrl}&token=${encodeURIComponent(state.authToken)}`
      : config.wsUrl;

    const mode = config.mode || 'webrtc,mse,mjpeg';
    videoRtcElement = createVideoRtcElement(wsUrl, mode);
    const fullscreenStream = document.querySelector('#camera-dialog[open] #camera-dialog-stream');
    (fullscreenStream ?? cameraContainer).appendChild(videoRtcElement);
    attachCameraMediaListeners(videoRtcElement);

    console.log(`[Camera] go2rtc stream started: ${config.wsUrl} (mode: ${mode})`);
    updateFpsDisplay();
  } catch (error) {
    if (requestId !== streamRequestId || !cameraContainer.isConnected) return;
    console.error('[Camera] Failed to load camera stream:', error);

    teardownCameraStreamElements();

    if (cameraPlaceholder) {
      const errorMessage = error instanceof Error ? error.message : 'Camera Configuration Error';
      cameraPlaceholder.textContent = errorMessage;
    }
    showElement('camera-placeholder');
  }
}

export function initializeCamera(): void {
  if (!state.printerFeatures?.hasCamera) {
    teardownCameraStreamElements();
    return;
  }

  void loadCameraStream();
}
