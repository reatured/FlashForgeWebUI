/**
 * @fileoverview SFTP file manager API routes for the WebUI server.
 *
 * Mirrors the desktop file manager IPC surface (file-manager-handlers.ts) over
 * authenticated REST so browser clients can browse, delete, and rename printer
 * files via the main-process FileManagerService. Unlike the desktop dialog
 * (which pins the context at window-open time in the main process), REST
 * clients pin the context themselves: the WebUI dialog captures the contextId
 * when it opens and passes it explicitly on every request, so switching the
 * active context mid-session never retargets operations.
 *
 * Routes:
 * - GET  /file-manager/support: cheap model-only support check (no SSH probe)
 * - GET  /file-manager/capabilities: model support + USB probe
 * - GET  /file-manager/files?storage=&path=: list a storage location
 * - POST /file-manager/delete { storage, paths }: batch delete
 * - POST /file-manager/rename { storage, path, newName }: rename in place
 * - GET  /file-manager/thumbnail?storage=&path=: cached/remote thumbnail fetch
 */

import { pipeline } from 'node:stream/promises';
import type { Response, Router } from 'express';
import type { FileManagerStorageKind } from '../../../types/file-manager';
import {
  FileManagerService,
  type FileManagerTarget,
  getFileManagerService,
} from '../../../services/FileManagerService';
import { detectPrinterModelType } from '../../../utils/PrinterUtils';
import { toAppError } from '../../../utils/error.utils';
import { type AuthenticatedRequest, PRINTER_FILE_CONTENT_PATH, PRINTER_FILE_COOKIE } from '../auth-middleware';
import {
  type ResolvedContext,
  type RouteDependencies,
  resolveContext,
  sendErrorResponse,
} from './route-helpers';

/** Convert a resolved printer context into a FileManagerService target. */
function toFileManagerTarget(resolution: ResolvedContext): FileManagerTarget {
  const details = resolution.context.printerDetails;
  return {
    contextId: resolution.contextId,
    ipAddress: details.IPAddress,
    serialNumber: details.SerialNumber,
    printerName: details.Name,
    modelType: details.modelType ?? detectPrinterModelType(details.printerModel),
  };
}

/** Validate the storage discriminator from query/body input. */
function parseStorage(value: unknown): FileManagerStorageKind | null {
  return value === 'internal' || value === 'usb' ? value : null;
}

/** Read a single string value from an Express query parameter. */
function readString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
}

/** The browser asks for a single byte range when starting or seeking a video. */
function parseRange(range: string | undefined, size: number): [number, number] | null {
  if (!range) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || size === 0 || (!match[1] && !match[2])) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start < size && start <= end ? [start, end] : null;
}

export function registerFileManagerRoutes(router: Router, deps: RouteDependencies): void {
  const service = getFileManagerService();

  router.post('/file-manager/browser/session', (req: AuthenticatedRequest, res: Response) => {
    if (req.auth?.token) {
      res.cookie(PRINTER_FILE_COOKIE, req.auth.token, {
        path: `/api${PRINTER_FILE_CONTENT_PATH}`,
        httpOnly: true,
        sameSite: 'strict',
        encode: String,
        secure: req.secure,
      });
    }
    return res.json({ success: true });
  });

  router.get('/file-manager/browser/videos', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) return sendErrorResponse(res, resolution.statusCode, resolution.error);
    try {
      const files = await service.listBrowserRecordings(toFileManagerTarget(resolution));
      return res.json({ success: true, files });
    } catch (error) {
      return sendErrorResponse(res, 502, toAppError(error).message);
    }
  });

  router.get('/file-manager/browser/video-thumbnail', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) return sendErrorResponse(res, resolution.statusCode, resolution.error);
    const path = readString(req.query?.path);
    if (!path) return sendErrorResponse(res, 400, 'Missing file path');
    try {
      const image = await service.getBrowserRecordingThumbnail(toFileManagerTarget(resolution), path);
      return res.json({ success: true, thumbnail: image ? `data:${image.type};base64,${image.data}` : null });
    } catch (error) {
      return sendErrorResponse(res, error instanceof RangeError ? 400 : 502, toAppError(error).message);
    }
  });

  router.post('/file-manager/browser/delete', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps, { requireBackendReady: true });
    if (!resolution.success) return sendErrorResponse(res, resolution.statusCode, resolution.error);
    const { path, kind } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof path !== 'string' || !path || (kind !== 'print' && kind !== 'video')) {
      return sendErrorResponse(res, 400, 'Invalid printer file request');
    }

    try {
      if (kind === 'print') {
        const status = await deps.backendManager.getPrinterStatus(resolution.contextId);
        if (!status.success) return sendErrorResponse(res, 503, 'Could not check printer status');
        const { printerState, currentJob } = status.status;
        const ready = ['idle', 'ready', 'completed', 'cancelled'].includes(printerState.toLowerCase());
        const activeFile = currentJob?.split('/').at(-1);
        if (!ready && (!activeFile || activeFile === path)) {
          return sendErrorResponse(res, 409, 'This file may be in use by the printer');
        }
      }
      const deleted = await service.deleteBrowserFile(
        toFileManagerTarget(resolution), path, kind === 'video'
      );
      if (!deleted) return sendErrorResponse(res, 404, 'Printer file not found');
      return res.json({ success: true });
    } catch (error) {
      return sendErrorResponse(res, error instanceof RangeError ? 400 : 502, toAppError(error).message);
    }
  });

  router.get(PRINTER_FILE_CONTENT_PATH, async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) return sendErrorResponse(res, resolution.statusCode, resolution.error);
    const path = readString(req.query?.path);
    const kind = req.query?.kind;
    if (!path || (kind !== 'print' && kind !== 'video')) {
      return sendErrorResponse(res, 400, 'Invalid printer file request');
    }

    try {
      const file = await service.openBrowserFile(toFileManagerTarget(resolution), path, kind === 'video');
      if (!file) return sendErrorResponse(res, 404, 'Printer file not found');
      if (res.destroyed) return;
      const range = parseRange(req.headers.range, file.size);
      res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
      if (!range) {
        return res.status(416).set('Content-Range', `bytes */${file.size}`).end();
      }

      const [start, end] = range;
      if (file.mediaType) res.type(file.mediaType);
      else res.attachment(file.name).type('application/octet-stream');
      res.set('Content-Length', String(end - start + 1));
      if (req.headers.range) {
        res.status(206).set('Content-Range', `bytes ${start}-${end}/${file.size}`);
      }
      if (req.method === 'HEAD' || file.size === 0) return res.end();
      await pipeline(file.stream(start, end), res);
      return;
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      return sendErrorResponse(res, error instanceof RangeError ? 400 : 502, toAppError(error).message);
    }
  });

  // Model-only support probe: cheap enough to gate topbar buttons on every
  // context switch (the full capabilities call opens an SSH session).
  router.get('/file-manager/support', (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse(res, resolution.statusCode, resolution.error);
    }
    const details = resolution.context.printerDetails;
    return res.json({
      success: true,
      supported: FileManagerService.isModelSupported(toFileManagerTarget(resolution).modelType),
      contextId: resolution.contextId,
      printerName: details.Name,
    });
  });

  router.get('/file-manager/capabilities', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse<{ success: boolean; error?: string; supported: boolean; usbPresent: boolean; usbMounts: string[] }>(res, resolution.statusCode, resolution.error, {
        supported: false,
        usbPresent: false,
        usbMounts: [],
      });
    }

    try {
      const capabilities = await service.getCapabilities(toFileManagerTarget(resolution));
      return res.json({ success: true, contextId: resolution.contextId, ...capabilities });
    } catch (error) {
      const appError = toAppError(error);
      return sendErrorResponse(res, 500, appError.message);
    }
  });

  router.get('/file-manager/files', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse(res, resolution.statusCode, resolution.error);
    }

    const storage = parseStorage(readString(req.query?.storage));
    if (!storage) {
      return sendErrorResponse(res, 400, 'Invalid storage kind');
    }
    const path = readString(req.query?.path) ?? '';

    try {
      const listing = await service.listFiles(toFileManagerTarget(resolution), storage, path);
      return res.json(listing);
    } catch (error) {
      const appError = toAppError(error);
      return sendErrorResponse(res, 500, appError.message);
    }
  });

  router.post('/file-manager/delete', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse(res, resolution.statusCode, resolution.error);
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const storage = parseStorage(body.storage);
    const paths = body.paths;
    if (!storage || !Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      return sendErrorResponse(res, 400, 'Invalid delete request');
    }

    try {
      const result = await service.deleteFiles(toFileManagerTarget(resolution), storage, paths as string[]);
      return res.json(result);
    } catch (error) {
      const appError = toAppError(error);
      return sendErrorResponse(res, 500, appError.message);
    }
  });

  router.post('/file-manager/rename', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse(res, resolution.statusCode, resolution.error);
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const storage = parseStorage(body.storage);
    if (!storage || typeof body.path !== 'string' || typeof body.newName !== 'string') {
      return sendErrorResponse(res, 400, 'Invalid rename request');
    }

    try {
      const result = await service.renameFile(toFileManagerTarget(resolution), storage, body.path, body.newName);
      return res.json(result);
    } catch (error) {
      const appError = toAppError(error);
      return sendErrorResponse(res, 500, appError.message);
    }
  });

  router.get('/file-manager/thumbnail', async (req: AuthenticatedRequest, res: Response) => {
    const resolution = resolveContext(req, deps);
    if (!resolution.success) {
      return sendErrorResponse(res, resolution.statusCode, resolution.error);
    }

    const storage = parseStorage(readString(req.query?.storage));
    const path = readString(req.query?.path);
    if (!storage || !path) {
      return sendErrorResponse(res, 400, 'Invalid thumbnail request');
    }

    try {
      const result = await service.getThumbnail(toFileManagerTarget(resolution), storage, path);
      return res.json(result);
    } catch (error) {
      const appError = toAppError(error);
      return sendErrorResponse(res, 500, appError.message);
    }
  });
}
