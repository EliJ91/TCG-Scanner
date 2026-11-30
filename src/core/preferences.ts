import { autoZoomOutLevels, defaults, motionSensitivityRange, photoWaitTimes, validBatchTarget, type Settings } from './types';
import { normalizeImageAdjustments } from './image-adjustments';
const key = 'cardslinger-settings';
const batchNameKey = 'cardslinger-custom-batch-name';
type SavedSettings = Partial<Settings> & { lockCamera?: boolean; debug?: boolean; focusLocked?: boolean; focusDistance?: number | null; autoAdjustZoom?: boolean; stackCards?: boolean; galleryNewestFirst?: boolean };
/** Migrate saved settings to the current controls. */
export function normalizeSettings(saved?: SavedSettings): Settings {
  const { lockCamera: _lockCamera, debug: _debug, focusLocked: _focusLocked, focusDistance: _focusDistance, autoAdjustZoom: _autoAdjustZoom, stackCards: _stackCards, galleryNewestFirst: _galleryNewestFirst, ...current } = saved ?? {};
  const next = { ...defaults, ...current };
  Object.assign(next, normalizeImageAdjustments(current));
  const version = current.captureVersion ?? 0;
  if (version < 2 || (version === 2 && next.stabilityMs === 220)) next.stabilityMs = defaults.stabilityMs;
  next.captureVersion = defaults.captureVersion;
  next.flipInterface = current.flipInterface === true;
  if (!validBatchTarget(next.batchTarget)) next.batchTarget = defaults.batchTarget;
  next.autoZoom = current.autoZoom === true;
  if (!validBatchTarget(next.autoZoomInterval)) next.autoZoomInterval = defaults.autoZoomInterval;
  if (!autoZoomOutLevels.includes(next.autoZoomOutPercent)) next.autoZoomOutPercent = defaults.autoZoomOutPercent;
  next.zoom = Number.isFinite(next.zoom) ? Math.max(1, Math.min(3, next.zoom)) : defaults.zoom;
  const savedWait = next.stabilityMs;
  next.stabilityMs = Number.isFinite(savedWait)
    ? photoWaitTimes.reduce((closest, wait) => Math.abs(wait - savedWait) < Math.abs(closest - savedWait) ? wait : closest)
    : defaults.stabilityMs;
  next.sensitivity = Number.isFinite(next.sensitivity)
    ? Math.max(motionSensitivityRange.min, Math.min(motionSensitivityRange.max, Math.round(next.sensitivity * 10000) / 10000))
    : defaults.sensitivity;
  next.quality = Number.isFinite(next.quality)
    ? Math.max(8, Math.min(10, Math.round(next.quality * 10))) / 10
    : defaults.quality;
  next.cameraId = typeof next.cameraId === 'string' ? next.cameraId : '';
  return next;
}
export function readCachedSettings(): SavedSettings | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : undefined;
  } catch { return undefined; }
}
export function cacheSettings(settings: SavedSettings) {
  try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* IndexedDB remains the persistent fallback. */ }
}
export function cachedBatchName() {
  try { return localStorage.getItem(batchNameKey)?.trim() || undefined; }
  catch { return undefined; }
}
export function cacheBatchName(name?: string) {
  try {
    if (name) localStorage.setItem(batchNameKey, name);
    else localStorage.removeItem(batchNameKey);
  } catch { /* The current batch name remains available in memory. */ }
}
