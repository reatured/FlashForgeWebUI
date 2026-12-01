/**
 * @fileoverview Dialog orchestration utilities for the WebUI client.
 *
 * Handles file selection, temperature prompts, and shared modal event
 * registration. These helpers keep `app.ts` focused on orchestration by
 * centralizing DOM interactions while delegating business logic (job start,
 * material matching, printer commands) through dependency callbacks.
 */

import type { ApiResponse, FileListResponse, WebUIJobFile } from '../app.js';
import { getCurrentContextId, state } from '../core/AppState.js';
import { apiRequest } from '../core/Transport.js';
import { $, hideElement, showElement, showToast } from '../shared/dom.js';
import {
  buildMaterialBadgeTooltip,
  formatJobPrintingTime,
  isAD5XJobFile,
  isMultiColorJobFile,
} from '../shared/formatting.js';
import { describeStoredFileTracking } from '../shared/stored-file-tracking.js';
import { clearPrinterFileCache, forgetCachedPrinterFile, getCachedPrinterFile, preloadPrinterFile, PRINTER_FILE_PREFETCH_LIMIT } from '../features/printer-file-cache.js';
import { loadSpoolmanConfig } from '../features/spoolman.js';

/**
 * A settable heater target. Single-nozzle printers use `bed`/`extruder`; the
 * Creator 5 series adds `chamber` and per-`tool` heaters (index is 0-based on the
 * wire, displayed as T1..Tn in the UI).
 */
export type TemperatureTarget =
  | { kind: 'bed' }
  | { kind: 'extruder' }
  | { kind: 'chamber' }
  | { kind: 'tool'; index: number };

interface TemperatureDialogElement extends HTMLElement {
  temperatureTarget?: TemperatureTarget;
}

/** Firmware chamber temperature ceiling (matches the desktop Creator 5 card). */
const CHAMBER_MAX_TEMP = 80;

export interface DialogHandlers {
  onStartPrintJob?: () => Promise<void> | void;
  onMaterialMatchingClosed?: () => void;
  onMaterialMatchingConfirm?: () => Promise<void> | void;
  onTemperatureSubmit?: (target: TemperatureTarget, temperature: number) => Promise<void> | void;
}

function temperatureTargetLabel(target: TemperatureTarget): string {
  switch (target.kind) {
    case 'bed':
      return 'Bed';
    case 'extruder':
      return 'Extruder';
    case 'chamber':
      return 'Chamber';
    case 'tool':
      return `Tool T${target.index + 1}`;
  }
}

function currentTargetTemperature(target: TemperatureTarget): number {
  const status = state.printerStatus;
  if (!status) {
    return 0;
  }
  switch (target.kind) {
    case 'bed':
      return status.bedTargetTemperature;
    case 'extruder':
      return status.nozzleTargetTemperature;
    case 'chamber':
      return status.chamberTargetTemperature ?? 0;
    case 'tool':
      return status.toolTemps?.[target.index]?.target ?? 0;
  }
}

let dialogHandlers: DialogHandlers = {};

interface BrowserRecording {
  name: string;
  path: string;
  size: number;
  modifiedAt: number;
}

type BrowserEntry = { kind: 'print'; job: WebUIJobFile } | { kind: 'video'; video: BrowserRecording };
let fileListRequestId = 0;
let printFiles: WebUIJobFile[] = [];
let videoFiles: BrowserRecording[] | null = null;
let fileTab: 'print' | 'video' = 'print';
let filePage = 0;
let fileSessionContext: string | null = null;
let videoListError = '';
let activePage: AbortController | null = null;
let activePreview: AbortController | null = null;
let previewUrl: string | null = null;

function stopPagePreload(): void {
  activePage?.abort();
  activePage = null;
}

function setPrinterFileHidden(id: string, hidden: boolean): void {
  const element = $(id);
  if (element) element.hidden = hidden;
}

function contextParams(): URLSearchParams {
  return new URLSearchParams(fileSessionContext ? { contextId: fileSessionContext } : {});
}

function fileContentUrl(entry: BrowserEntry): string {
  const params = contextParams();
  params.set('kind', entry.kind);
  params.set('path', entry.kind === 'print' ? entry.job.fileName : entry.video.path);
  params.set('version', String(entry.kind === 'video' ? entry.video.modifiedAt : fileListRequestId));
  return `/api/file-manager/browser/content?${params}`;
}

export function isPrinterReadyForStoredJob(printerState: string | undefined): boolean {
  return printerState === 'Ready' || printerState === 'Completed' || printerState === 'Cancelled';
}

export function updateFilePrintAvailability(): void {
  const button = document.querySelector<HTMLButtonElement>('#print-file-btn');
  const modal = $('file-modal');
  if (!button || !modal || modal.classList.contains('hidden')) return;

  const ready = state.isConnected && isPrinterReadyForStoredJob(state.printerStatus?.printerState);
  const deleting = document.querySelector<HTMLButtonElement>('#printer-file-delete')?.disabled;
  button.disabled = !ready || !state.selectedFile || Boolean(deleting);
  const status = $('printer-file-status');
  if (status) status.textContent = ready ? '' : 'Printing is available when the printer is ready.';
}

export async function loadFileList(source: 'recent' | 'local'): Promise<void> {
  if (state.authRequired && !state.authToken) {
    return;
  }

  // Defensive: Creator 5 series exposes no resident-file material mappings over
  // the local API, so local/recent jobs can't be started. The entry buttons are
  // also disabled for these printers (see updateButtonStates in panels.ts); this
  // guard keeps any other caller from dead-ending too.
  // The AD5X has no local file listing either, so 'local' is refused for every
  // material-station printer.
  if (
    state.printerFeatures?.hasMultiTool ||
    (source === 'local' && state.printerFeatures?.hasMaterialStation)
  ) {
    showToast('Local job management is not available on this printer.', 'error');
    return;
  }

  // The stored-file tracking indicator needs the Spoolman slot assignments;
  // fetch them lazily if the Spoolman panel has never loaded the config.
  if (state.spoolmanConfig === null) {
    void loadSpoolmanConfig();
  }

  const context = getCurrentContextId();
  const requestId = ++fileListRequestId;
  try {
    const result = await apiRequest<FileListResponse>(`/api/jobs/${source}`);
    if (requestId !== fileListRequestId || context !== getCurrentContextId()) return;

    if (result.success && result.files) {
      state.jobMetadata.clear();
      result.files.forEach((file) => {
        state.jobMetadata.set(file.fileName, file);
      });
      showFileModal(result.files, source);
    } else {
      showToast('Failed to load files', 'error');
    }
  } catch (error) {
    if (requestId !== fileListRequestId || context !== getCurrentContextId()) return;
    console.error('Failed to load files:', error);
    showToast('Failed to load files', 'error');
  }
}

export function showFileModal(files: WebUIJobFile[], source: 'recent' | 'local'): void {
  const modal = $('file-modal');
  const fileList = $('file-list');
  const title = $('modal-title');

  if (!modal || !fileList || !title) {
    return;
  }

  title.textContent = source === 'recent' ? 'Recent Files' : 'Printer files';
  const search = document.querySelector<HTMLInputElement>('#filter-printer-files');
  if (search) search.value = '';
  fileSessionContext = getCurrentContextId();
  printFiles = files;
  videoFiles = null;
  videoListError = '';
  fileTab = 'print';
  filePage = 0;
  closePrinterFileDetail();
  setPrinterFileHidden('printer-file-tabs', source === 'recent');
  showElement('file-modal');
  renderPrinterFilePage();
  search?.focus();
}

function renderPrinterFilePage(): void {
  stopPagePreload();
  const fileList = $('file-list');
  const empty = $('printer-files-empty');
  const search = document.querySelector<HTMLInputElement>('#filter-printer-files');
  const size = document.querySelector<HTMLSelectElement>('#printer-files-page-size');
  if (!fileList || !empty || !search || !size) return;

  $('printer-files-tab')?.setAttribute('aria-pressed', String(fileTab === 'print'));
  $('video-files-tab')?.setAttribute('aria-pressed', String(fileTab === 'video'));

  const query = search.value.trim().toLowerCase();
  const entries: BrowserEntry[] = fileTab === 'print'
    ? printFiles.filter((file) =>
        file.fileName.toLowerCase().includes(query) || file.displayName?.toLowerCase().includes(query)
      ).map((job) => ({ kind: 'print', job }))
    : (videoFiles ?? []).filter((file) =>
        file.name.toLowerCase().includes(query)
      ).map((video) => ({ kind: 'video', video }));
  const pageSize = Number(size.value);
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  filePage = Math.min(filePage, pageCount - 1);
  const page = entries.slice(filePage * pageSize, (filePage + 1) * pageSize);
  const previous = document.querySelector<HTMLButtonElement>('#printer-files-prev');
  const next = document.querySelector<HTMLButtonElement>('#printer-files-next');
  if (previous) previous.disabled = filePage === 0;
  if (next) next.disabled = filePage >= pageCount - 1;
  const pageIndicator = $('printer-files-page');
  if (pageIndicator) pageIndicator.textContent = `Page ${filePage + 1} of ${pageCount} · ${entries.length} files`;

  fileList.replaceChildren();
  empty.hidden = page.length > 0;
  empty.textContent = fileTab === 'video' && videoListError ? videoListError
    : fileTab === 'video' && videoFiles === null ? 'Loading recordings…'
    : query ? 'No matching files.'
    : fileTab === 'video' ? 'No recordings found.' : 'No files found on this printer.';

  const cards = page.map((entry) => {
    if (entry.kind === 'video') {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'file-item';
      const poster = document.createElement('span');
      poster.className = 'file-thumbnail loading';
      poster.textContent = 'Video';
      const name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = entry.video.name;
      item.append(poster, name);
      item.title = entry.video.name;
      item.addEventListener('click', () => openPrinterFile(entry, poster));
      fileList.appendChild(item);
      return { entry, poster };
    }

    const file = entry.job;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'file-item';
    item.dataset.filename = file.fileName;

    const thumbnail = document.createElement('span');
    thumbnail.className = 'file-thumbnail loading';
    thumbnail.textContent = 'Loading…';
    item.appendChild(thumbnail);

    const body = document.createElement('span');
    body.className = 'file-item-body';

    const header = document.createElement('span');
    header.className = 'file-item-header';

    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = file.displayName || file.fileName;
    header.appendChild(name);

    if (isMultiColorJobFile(file)) {
      const badge = document.createElement('span');
      badge.className = 'file-badge multi-color';
      badge.textContent = 'Multi-color';
      badge.title = buildMaterialBadgeTooltip(file);
      header.appendChild(badge);
    }

    body.appendChild(header);

    const meta = document.createElement('span');
    meta.className = 'file-meta';

    const printingTimeLabel = formatJobPrintingTime(file.printingTime);
    if (printingTimeLabel) {
      const printingTime = document.createElement('span');
      printingTime.className = 'file-meta-item';
      printingTime.textContent = printingTimeLabel;
      meta.appendChild(printingTime);
    }

    if (file.totalFilamentWeight) {
      const material = document.createElement('span');
      material.className = 'file-meta-item';
      material.textContent = `${file.totalFilamentWeight.toFixed(1)} g`;
      meta.appendChild(material);
    }

    const trackingHint = describeStoredFileTracking(file, {
      spoolmanEnabled: Boolean(state.spoolmanConfig?.enabled),
      hasStation: Boolean(state.printerFeatures?.hasMaterialStation),
    });
    if (trackingHint) {
      const indicator = document.createElement('span');
      indicator.className = `file-meta-item spoolman-track-hint ${
        trackingHint.tracked ? 'spoolman-track-hint--tracked' : 'spoolman-track-hint--untracked'
      }`;
      indicator.textContent = trackingHint.label;
      if (trackingHint.tooltip) {
        indicator.title = trackingHint.tooltip;
      }
      meta.appendChild(indicator);
    }

    if (isAD5XJobFile(file) && file.toolDatas.length > 0) {
      const requirementSummary = document.createElement('span');
      requirementSummary.className = 'file-material-requirements';

      file.toolDatas.forEach((tool) => {
        const chip = document.createElement('span');
        chip.className = 'material-chip';

        const swatch = document.createElement('span');
        swatch.className = 'material-color';
        swatch.style.backgroundColor = tool.materialColor;

        const label = document.createElement('span');
        label.className = 'material-label';
        label.textContent = tool.materialName;

        chip.appendChild(swatch);
        chip.appendChild(label);
        requirementSummary.appendChild(chip);
      });

      meta.appendChild(requirementSummary);
    }

    if (meta.childElementCount > 0) {
      body.appendChild(meta);
    }

    item.appendChild(body);

    item.title = file.displayName || file.fileName;
    item.addEventListener('click', () => openPrinterFile(entry, thumbnail));
    fileList.appendChild(item);
    return { entry, poster: thumbnail };
  });

  if (!cards.length || document.hidden) return;
  activePage = new AbortController();
  const { signal } = activePage;
  // Yield a frame so navigation and the file names paint before preview requests.
  requestAnimationFrame(() => {
    if (!signal.aborted) void loadPrinterFilePage(cards, signal);
  });
}

interface JobThumbnailResponse extends ApiResponse {
  thumbnail?: string | null;
}

async function fetchPrinterFileThumbnail(entry: BrowserEntry, signal: AbortSignal): Promise<string | null> {
  const params = contextParams();
  if (entry.kind === 'print') params.set('filename', entry.job.fileName);
  else params.set('path', entry.video.path);
  const endpoint = entry.kind === 'print'
    ? '/api/jobs/thumbnail' : '/api/file-manager/browser/video-thumbnail';
  try {
    const { success, thumbnail } = await apiRequest<JobThumbnailResponse>(
      `${endpoint}?${params}`, { signal }
    );
    if (success && thumbnail && thumbnail.length <= 1_400_000) {
      return thumbnail.startsWith('data:image/') ? thumbnail : `data:image/png;base64,${thumbnail}`;
    }
  } catch {
    // Keep the placeholder if the printer has no thumbnail.
  }
  return null;
}

async function loadPrinterFilePage(
  cards: { entry: BrowserEntry; poster: HTMLElement }[],
  signal: AbortSignal
): Promise<void> {
  for (const { entry, poster } of cards) {
    if (signal.aborted) return;
    const thumbnail = await fetchPrinterFileThumbnail(entry, signal);
    if (signal.aborted) return;

    poster.classList.remove('loading');
    const label = entry.kind === 'video' ? 'Video' : 'Print';
    poster.textContent = label;
    if (thumbnail) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = thumbnail;
      poster.replaceChildren(image);
      try {
        await image.decode();
      } catch {
        poster.textContent = label;
      }
    }
  }

  const urls = new Set(cards.filter(({ entry }) =>
    entry.kind === 'print' || entry.video.size <= PRINTER_FILE_PREFETCH_LIMIT
  ).map(({ entry }) => fileContentUrl(entry)));
  for (const url of urls) {
    if (signal.aborted) return;
    try {
      if (!(await preloadPrinterFile(url, signal, urls))) return;
    } catch {
      if (signal.aborted) return;
    }
  }
}

function closePrinterFileDetail(): void {
  activePreview?.abort();
  activePreview = null;
  const video = document.querySelector<HTMLVideoElement>('#printer-file-video');
  if (video?.hasAttribute('src')) {
    video.removeAttribute('src');
    video.load();
  }
  video?.removeAttribute('poster');
  const download = $('printer-file-download');
  download?.removeAttribute('href');
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('printer-file-preview')?.replaceChildren();
  state.selectedFile = null;
  setPrinterFileHidden('printer-file-detail', true);
  setPrinterFileHidden('printer-file-actions', true);
  setPrinterFileHidden('printer-files-grid', false);
}

async function deletePrinterFile(entry: BrowserEntry, signal: AbortSignal): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>('#printer-file-delete');
  const path = entry.kind === 'print' ? entry.job.fileName : entry.video.path;
  const name = entry.kind === 'print' ? entry.job.fileName : entry.video.name;
  if (!button || button.disabled || !window.confirm(`Permanently delete “${name}” from the printer?`)) return;

  const contextId = fileSessionContext;
  const contentUrl = fileContentUrl(entry);
  button.disabled = true;
  updateFilePrintAvailability();
  try {
    const result = await apiRequest<ApiResponse>('/api/file-manager/browser/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contextId, kind: entry.kind, path }),
    });
    if (!result.success) throw new Error(result.error || 'Could not delete the file.');
    forgetCachedPrinterFile(contentUrl);
    if (contextId !== fileSessionContext || $('file-modal')?.classList.contains('hidden')) return;

    if (entry.kind === 'print') {
      printFiles = printFiles.filter((file) => file.fileName !== path);
      state.jobMetadata.delete(path);
    } else {
      videoFiles = videoFiles?.filter((file) => file.path !== path) ?? null;
    }
    if (!signal.aborted) closePrinterFileDetail();
    if (!$('printer-files-grid')?.hidden) renderPrinterFilePage();
    showToast('File deleted from the printer', 'success');
  } catch (error) {
    if (!signal.aborted) {
      const message = error instanceof Error ? error.message : 'Could not delete the file.';
      showToast(message, 'error');
    }
  } finally {
    if (!signal.aborted) {
      button.disabled = false;
      updateFilePrintAvailability();
    }
  }
}

function openPrinterFile(entry: BrowserEntry, poster: HTMLElement): void {
  stopPagePreload();
  closePrinterFileDetail();
  setPrinterFileHidden('printer-files-grid', true);
  setPrinterFileHidden('printer-file-detail', false);

  const name = entry.kind === 'print' ? entry.job.displayName || entry.job.fileName : entry.video.name;
  const title = $('printer-file-name');
  const error = $('printer-file-error');
  const download = document.querySelector<HTMLAnchorElement>('#printer-file-download');
  const video = document.querySelector<HTMLVideoElement>('#printer-file-video');
  if (!title || !error || !download || !video) return;
  title.textContent = name;
  error.textContent = '';
  video.hidden = entry.kind !== 'video';
  download.hidden = true;
  setPrinterFileHidden('printer-file-actions', entry.kind !== 'print');
  if (entry.kind === 'print') {
    state.selectedFile = entry.job.fileName;
    download.download = entry.job.fileName;
  }
  $('printer-file-back')?.focus();

  activePreview = new AbortController();
  const { signal } = activePreview;
  const deleteButton = document.querySelector<HTMLButtonElement>('#printer-file-delete');
  if (deleteButton) {
    deleteButton.disabled = false;
    deleteButton.onclick = () => void deletePrinterFile(entry, signal);
  }
  updateFilePrintAvailability();
  const renderThumb = (thumbnail: string): void => {
    if (entry.kind === 'video') {
      video.poster = thumbnail;
    } else {
      const image = document.createElement('img');
      image.alt = 'Print preview';
      image.src = thumbnail;
      $('printer-file-preview')?.appendChild(image);
    }
  };
  const thumbnail = poster.querySelector('img')?.getAttribute('src');
  if (thumbnail) renderThumb(thumbnail);
  else {
    void fetchPrinterFileThumbnail(entry, signal).then((image) => {
      if (image && !signal.aborted) renderThumb(image);
    });
  }

  const contentUrl = fileContentUrl(entry);
  const cached = getCachedPrinterFile(contentUrl);
  const attach = (url: string): void => {
    if (entry.kind === 'video') video.src = url;
    else {
      download.href = url;
      download.hidden = false;
    }
  };
  if (cached) {
    previewUrl = URL.createObjectURL(cached);
    attach(previewUrl);
    return;
  }

  void apiRequest<ApiResponse>('/api/file-manager/browser/session', { method: 'POST', signal })
    .then(async (result) => {
      if (signal.aborted) return;
      if (!result.success) throw new Error('File session failed');
      if (entry.kind === 'print') {
        const response = await fetch(contentUrl, { method: 'HEAD', signal, cache: 'no-store' });
        if (!response.ok) throw new Error('File is unavailable');
      }
      if (!signal.aborted) attach(contentUrl);
    }).catch(() => {
      if (!signal.aborted) {
        download.hidden = true;
        error.textContent = entry.kind === 'video'
          ? 'Recording playback is unavailable. Check the printer’s SSH settings.'
          : 'File download is unavailable. Check the printer’s SSH settings.';
      }
    });
}

async function selectPrinterFileTab(tab: 'print' | 'video'): Promise<void> {
  fileTab = tab;
  filePage = 0;
  renderPrinterFilePage();
  if (tab !== 'video' || videoFiles !== null) return;

  const context = fileSessionContext;
  const requestId = fileListRequestId;
  try {
    const result = await apiRequest<ApiResponse & { files?: BrowserRecording[] }>(
      `/api/file-manager/browser/videos?${contextParams()}`
    );
    if (context !== fileSessionContext || requestId !== fileListRequestId) return;
    videoFiles = result.success ? result.files ?? [] : null;
    videoListError = result.success ? '' : 'Could not read recordings. Check the printer’s SSH settings.';
  } catch {
    if (requestId !== fileListRequestId) return;
    videoListError = 'Could not read recordings. Check the printer’s SSH settings.';
  }
  if (fileTab === 'video') renderPrinterFilePage();
}

export function showTemperatureDialog(target: TemperatureTarget): void {
  const dialog = $('temp-dialog');
  const title = $('temp-dialog-title');
  const message = $('temp-dialog-message');
  const input = $('temp-input') as HTMLInputElement | null;

  if (!dialog || !title || !message || !input) {
    return;
  }

  const label = temperatureTargetLabel(target);
  const maxNote = target.kind === 'chamber' ? `, max ${CHAMBER_MAX_TEMP}` : '';
  title.textContent = `Set ${label} Temperature`;
  message.textContent = `Enter ${label} temperature (°C)${maxNote}:`;

  input.value = state.printerStatus
    ? Math.round(currentTargetTemperature(target)).toString()
    : '0';

  (dialog as TemperatureDialogElement).temperatureTarget = target;
  showElement('temp-dialog');
  input.focus();
  input.select();
}

export async function setTemperature(): Promise<void> {
  const dialog = $('temp-dialog') as TemperatureDialogElement | null;
  const input = $('temp-input') as HTMLInputElement | null;

  if (!dialog || !input) {
    return;
  }

  const target = dialog.temperatureTarget;
  const temperature = parseInt(input.value, 10);

  if (!target) {
    showToast('Unknown temperature target', 'error');
    return;
  }

  // Chamber is capped at CHAMBER_MAX_TEMP by the range check below (no separate clamp needed).
  const maxTemperature = target.kind === 'chamber' ? CHAMBER_MAX_TEMP : 300;
  if (Number.isNaN(temperature) || temperature < 0 || temperature > maxTemperature) {
    showToast('Invalid temperature value', 'error');
    return;
  }

  if (!dialogHandlers.onTemperatureSubmit) {
    showToast('Temperature control unavailable', 'error');
    return;
  }

  try {
    await dialogHandlers.onTemperatureSubmit(target, temperature);
    hideElement('temp-dialog');
  } catch (error) {
    console.error('Failed to submit temperature command:', error);
    showToast('Failed to set temperature', 'error');
  }
}

export function setupDialogEventHandlers(handlers: DialogHandlers = {}): void {
  dialogHandlers = handlers;

  const resetPage = (): void => {
    filePage = 0;
    renderPrinterFilePage();
  };
  $('filter-printer-files')?.addEventListener('input', resetPage);
  $('printer-files-page-size')?.addEventListener('change', resetPage);
  $('printer-files-prev')?.addEventListener('click', () => {
    filePage = Math.max(0, filePage - 1);
    renderPrinterFilePage();
  });
  $('printer-files-next')?.addEventListener('click', () => {
    filePage++;
    renderPrinterFilePage();
  });
  $('printer-files-tab')?.addEventListener('click', () => void selectPrinterFileTab('print'));
  $('video-files-tab')?.addEventListener('click', () => void selectPrinterFileTab('video'));
  $('printer-file-back')?.addEventListener('click', () => {
    closePrinterFileDetail();
    renderPrinterFilePage();
  });
  $('printer-file-video')?.addEventListener('error', () => {
    const error = $('printer-file-error');
    if (error) error.textContent = 'This recording could not be played in this browser.';
  });
  document.addEventListener('keydown', (event) => {
    const modal = $('file-modal');
    if (event.key === 'Escape' && modal && !modal.classList.contains('hidden') && !isMaterialMatchingVisible()) {
      const detail = $('printer-file-detail');
      if (detail && !detail.hidden) {
        closePrinterFileDetail();
        renderPrinterFilePage();
      } else {
        closeFileModal();
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopPagePreload();
    } else if (!$('file-modal')?.classList.contains('hidden') && !$('printer-files-grid')?.hidden) {
      renderPrinterFilePage();
    }
  });
  window.addEventListener('pagehide', () => {
    closeFileModal();
    clearPrinterFileCache();
  });
  const closeModalBtn = $('close-modal');
  const printFileBtn = $('print-file-btn');

  closeModalBtn?.addEventListener('click', () => {
    closeFileModal();
  });

  printFileBtn?.addEventListener('click', () => {
    if (dialogHandlers.onStartPrintJob) {
      void dialogHandlers.onStartPrintJob();
    }
  });

  const materialModalClose = $('material-matching-close');
  materialModalClose?.addEventListener('click', () => {
    dialogHandlers.onMaterialMatchingClosed?.();
  });

  const materialModalCancel = $('material-matching-cancel');
  materialModalCancel?.addEventListener('click', () => {
    dialogHandlers.onMaterialMatchingClosed?.();
  });

  const materialModalConfirm = $('material-matching-confirm');
  materialModalConfirm?.addEventListener('click', () => {
    if (dialogHandlers.onMaterialMatchingConfirm) {
      void dialogHandlers.onMaterialMatchingConfirm();
    }
  });

  const closeTempBtn = $('close-temp-dialog');
  const tempCancelBtn = $('temp-cancel');
  const tempConfirmBtn = $('temp-confirm');
  const tempInput = $('temp-input') as HTMLInputElement | null;

  closeTempBtn?.addEventListener('click', () => hideElement('temp-dialog'));
  tempCancelBtn?.addEventListener('click', () => hideElement('temp-dialog'));
  tempConfirmBtn?.addEventListener('click', () => {
    void setTemperature();
  });

  tempInput?.addEventListener('keypress', (event) => {
    if (event.key === 'Enter') {
      void setTemperature();
    }
  });
}

export function closeFileModal(): void {
  fileListRequestId++;
  hideElement('file-modal');
  state.selectedFile = null;
  stopPagePreload();
  closePrinterFileDetail();
  $('file-list')?.replaceChildren();
  printFiles = [];
  videoFiles = null;

  if (isMaterialMatchingVisible()) {
    dialogHandlers.onMaterialMatchingClosed?.();
  } else {
    state.pendingJobStart = null;
  }
}

function isMaterialMatchingVisible(): boolean {
  const modal = document.getElementById('material-matching-modal');
  return Boolean(modal && !modal.classList.contains('hidden'));
}
