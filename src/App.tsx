import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowDownUp, ArrowLeft, ArrowRight, Camera, Check, CheckCheck, ChevronRight, CircleHelp, Coffee, Focus, Images, Layers3, LoaderCircle, Menu, MessageSquare, Minus, Pause, Pencil, Play, Plus, RotateCw, ScanLine, Settings2, ShieldCheck, Square, Trash2, TriangleAlert, Volume2, X, Zap } from 'lucide-react';
import { FeedbackForm } from './FeedbackForm';
import { useScanner, type ScannerAlert } from './useScanner';
import { ImageAdjustments } from './ImageAdjustments';
import { useImageAdjustmentFilter } from './ImageAdjustmentFilter';
import { useTheme } from './useTheme';
import { BlobImage, PhotoViewer, useReviewPhoto } from './PhotoViewer';
import { createZip, downloadArchive, rotateScan } from './core/export';
import { archiveFilename, filename, maxBatchTarget, message, motionSensitivityRange, photoTimestamp, photoWaitTimes, validBatchTarget, validZoomOutPercent, type Batch, type Scan } from './core/types';

const photoQualities = [
  { value: 0.8, label: 'Lowest' },
  { value: 0.9, label: 'Balanced' },
  { value: 1, label: 'Best' },
];
const feedbackEndpoint = import.meta.env.VITE_FEEDBACK_URL?.trim();
const photoHoldMs = 450;
const photoHoldSlop = 10;

const scannerAlertContent = {
  'batch-full': { title: 'Batch Full', detail: 'You reached the batch limit.', Icon: CheckCheck },
  error: { title: 'Scanner Error', detail: '', Icon: TriangleAlert },
  'error-preview': { title: 'Error Sound Preview', detail: 'This sound plays when the scanner reports a problem.', Icon: Volume2 },
};

function ScannerAlertBanner({ alert }: { alert: ScannerAlert }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.showPopover?.(); }, []);
  const { title, detail, Icon } = scannerAlertContent[alert.kind];
  return <div ref={ref} popover="manual" className={`scanner-alert ${alert.kind}`} role={alert.kind === 'error' ? 'alert' : 'status'}>
    <Icon size={22} aria-hidden="true" />
    <div><strong>{title}</strong><p>{alert.detail ?? detail}</p></div>
  </div>;
}

function Dialog({ title, children, close, wide = false, className = '' }: { title: string; children: ReactNode; close: () => void; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} aria-labelledby={titleId} className={`${wide ? 'dialog wide' : 'dialog'} ${className}`} onCancel={event => { event.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="dialog-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={20} /></button></div>
    {children}
  </dialog>;
}
function OriginalPhoto({ id, load }: { id: string; load(id: string): Promise<Blob | undefined> }) {
  const [blob, setBlob] = useState<Blob>();
  useEffect(() => {
    let active = true; void load(id).then(value => { if (active) setBlob(value); }).catch(() => {});
    return () => { active = false; };
  }, [id, load]);
  return blob ? <BlobImage blob={blob} alt="Retained original photo" /> : <div className="original-placeholder" aria-label="Original photo saved"><Camera size={20} /></div>;
}

function BatchExport({ batch, scans, saving, disabled, close, completed }: {
  batch: Batch;
  scans: Scan[];
  saving: boolean;
  disabled: boolean;
  close(): void;
  completed(): void;
}) {
  const [build, setBuild] = useState<{ progress: number } | { blob: Blob; scans: Scan[] } | { error: string }>({ progress: 0 });
  const [downloading, setDownloading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => { if (downloaded) completed(); }, [downloaded, completed]);

  useEffect(() => {
    if (saving) return;
    let current = true;
    setBuild({ progress: 0 });
    void createZip(scans, progress => {
      if (current) setBuild(previous => 'progress' in previous && previous.progress === progress ? previous : { progress });
    }).then(blob => {
      if (current) setBuild({ blob, scans });
    }).catch(error => {
      if (current) setBuild({ error: `Could not prepare the ZIP. ${message(error)}` });
    });
    return () => { current = false; };
  }, [scans, saving]);

  const archiveName = archiveFilename(batch.name, batch.number);
  const file = 'blob' in build && build.scans === scans
    ? new File([build.blob], archiveName, { type: 'application/zip' }) : undefined;
  const ready = !!file && !disabled && !downloading;

  const download = () => {
    if (!file || !ready) return;
    setDownloading(true);
    setActionError('');
    try {
      downloadArchive(file);
      setDownloaded(true);
    } catch (error) {
      setActionError(`Could not download the ZIP. ${message(error)}`);
    } finally { setDownloading(false); }
  };

  return <Dialog title="Export batch" close={close}>
    <div className="confirm-content">
      <p className="archive-preview">{archiveName}</p>
      {saving ? <p className="setting-hint" role="status">Waiting for photos to finish saving…</p> : <>
        <p className="setting-hint">{scans.length} saved photos in this ZIP.</p>
        {'progress' in build && <>
          <p className="setting-hint">Preparing ZIP · {build.progress}%</p>
          <div className="progress-track" role="progressbar" aria-label="ZIP export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={build.progress}><div style={{ width: `${build.progress}%` }} /></div>
        </>}
        {'error' in build && <p className="name-error" role="alert">{build.error}</p>}
      </>}
      {actionError && <p className="name-error" role="alert">{actionError}</p>}
    </div>
    <div className="dialog-footer">
      <button type="button" className="button dark" disabled={!ready} onClick={download}><ArrowDownToLine size={16} />Download ZIP</button>
    </div>
  </Dialog>;
}

export default function App() {
  const s = useScanner();
  const theme = useTheme();
  const imageFilter = useImageAdjustmentFilter(s.settings);
  const [showMenu, setShowMenu] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [quantityDraft, setQuantityDraft] = useState('');
  const [quantityError, setQuantityError] = useState('');
  const [showGallery, setShowGallery] = useState(false);
  const [gallerySelection, setGallerySelection] = useState<Set<string>>();
  const galleryHold = useRef<{ pointerId: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const heldPhoto = useRef<string | undefined>(undefined);
  const [showSettings, setShowSettings] = useState(false);
  const [showImageAdjustments, setShowImageAdjustments] = useState(false);
  const [zoomIntervalDraft, setZoomIntervalDraft] = useState<string>();
  const [zoomOutDraft, setZoomOutDraft] = useState<string>();
  useEffect(() => { if (!showSettings) setZoomOutDraft(undefined); }, [showSettings]);
  const zoomOutInvalid = zoomOutDraft !== undefined && !validZoomOutPercent(Number(zoomOutDraft));
  const [showHelp, setShowHelp] = useState(false); const [selected, setSelected] = useState<string>();
  const [clearPrompt, setClearPrompt] = useState<'manual' | 'download'>();
  const [deleteIds, setDeleteIds] = useState<string[]>();
  const [deleteError, setDeleteError] = useState('');
  const [working, setWorking] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [showName, setShowName] = useState(false); const [nameDraft, setNameDraft] = useState(''); const [nameError, setNameError] = useState('');
  const [installPrompt, setInstallPrompt] = useState<Event & { prompt(): Promise<void> }>();
  useEffect(() => {
    const handler = (e: Event) => { e.preventDefault(); setInstallPrompt(e as Event & { prompt(): Promise<void> }); };
    window.addEventListener('beforeinstallprompt', handler); return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);
  useEffect(() => () => clearTimeout(galleryHold.current?.timer), []);
  const busy = s.session === 'starting' || s.session === 'scanning';
  const autoMode = s.settings.captureMode === 'auto';
  const movementTolerance = Math.round((s.settings.sensitivity - motionSensitivityRange.min) * 10000);
  const setMovementTolerance = (value: number) => s.setSettings({
    ...s.settings, sensitivity: (motionSensitivityRange.min * 10000 + Math.max(0, Math.min(100, value))) / 10000,
  });
  const editingDisabled = busy || s.pending > 0 || working;
  const target = s.settings.batchTarget;
  const count = s.scans.length, quantity = s.batch?.target ?? target;
  const minimumQuantity = Math.max(1, count);
  const sizeDisabled = !s.loaded || s.session === 'starting' || s.pending > 0 || working;
  const batchReserved = s.batchAtLimit;
  const progress = Math.min(100, count / quantity * 100);
  const galleryScans = useMemo(() => [...s.scans].reverse(), [s.scans]);
  const selectedCount = gallerySelection?.size ?? 0;
  const activeIndex = selected ? galleryScans.findIndex(scan => scan.id === selected) : -1;
  const requestedPhoto = galleryScans[activeIndex];
  const reviewedPhoto = useReviewPhoto(requestedPhoto);
  const active = reviewedPhoto?.scan ?? requestedPhoto;
  const movePhoto = (direction: -1 | 1) => {
    const next = galleryScans[activeIndex + direction];
    if (next) setSelected(next.id);
  };
  const openBatch = () => { setQuantityDraft(String(quantity)); setQuantityError(''); setShowBatch(true); };
  const changeBatchSize = async (next: number) => {
    if (sizeDisabled) return;
    if (!validBatchTarget(next, count)) {
      setQuantityError(`Enter a whole number from ${minimumQuantity} to ${maxBatchTarget}.`);
      return;
    }
    setQuantityError('');
    if (!s.batch) {
      s.setSettings({ ...s.settings, batchTarget: next });
      setQuantityDraft(String(next));
      return;
    }
    setWorking(true);
    try {
      await s.resizeBatch(next);
      setQuantityDraft(String(next));
    } catch (error) {
      setQuantityError(message(error));
    } finally { setWorking(false); }
  };
  const safe = async (action: () => Promise<unknown>) => { setWorking(true); try { await action(); } catch (err) { s.setError(message(err)); } finally { setWorking(false); } };
  const openExport = () => {
    if (busy) s.pause();
    setExportOpen(true);
  };
  const exportButton = () => <button className="button dark" aria-label={`Export ZIP, ${count} saved photos`} disabled={!count || working} onClick={openExport}><ArrowDownToLine size={17} />Export ZIP<span className="button-count">{count}</span></button>;
  const newBatchButton = () => s.batch && <button type="button" className="button danger-outline" disabled={working} onClick={() => {
    if (busy) s.pause();
    setClearPrompt('manual');
  }}>New batch</button>;
  const cancelPhotoHold = (pointerId?: number) => {
    const hold = galleryHold.current;
    if (hold && (pointerId === undefined || hold.pointerId === pointerId)) {
      clearTimeout(hold.timer);
      galleryHold.current = undefined;
    }
  };
  const closeGallery = () => {
    cancelPhotoHold();
    heldPhoto.current = undefined;
    setShowGallery(false);
    setGallerySelection(undefined);
  };
  const selectPhoto = (id: string) => {
    cancelPhotoHold();
    heldPhoto.current = id;
    if (busy) s.pause();
    setGallerySelection(new Set([id]));
  };
  const beginPhotoHold = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    cancelPhotoHold();
    if (event.button !== 0 || !event.isPrimary) return;
    heldPhoto.current = undefined;
    if (gallerySelection) return;
    galleryHold.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      timer: setTimeout(() => selectPhoto(id), photoHoldMs),
    };
  };
  const movePhotoHold = (event: PointerEvent<HTMLButtonElement>) => {
    const hold = galleryHold.current;
    if (hold?.pointerId === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > photoHoldSlop) {
      cancelPhotoHold(event.pointerId);
    }
  };
  const endPhotoHold = (event: PointerEvent<HTMLButtonElement>) => cancelPhotoHold(event.pointerId);
  const openScan = (id: string) => {
    const held = heldPhoto.current === id;
    heldPhoto.current = undefined;
    if (held) return;
    if (!gallerySelection) { setSelected(id); return; }
    setGallerySelection(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const requestDelete = (ids: string[]) => {
    setDeleteError('');
    setDeleteIds(ids);
  };
  const confirmDelete = async () => {
    if (!deleteIds || editingDisabled) return;
    setWorking(true);
    setDeleteError('');
    try {
      await s.removeScans(deleteIds);
      setSelected(undefined);
      setGallerySelection(undefined);
      setDeleteIds(undefined);
    } catch (error) {
      setDeleteError(message(error));
    } finally { setWorking(false); }
  };
  const gallery = () => <>
    {count ? <div className="gallery-grid">{galleryScans.map((scan, index) => {
      const picked = gallerySelection?.has(scan.id);
      return <button type="button" className="scan-tile" key={scan.id} aria-pressed={picked}
        onPointerDown={event => beginPhotoHold(event, scan.id)} onPointerMove={movePhotoHold}
        onPointerUp={endPhotoHold} onPointerCancel={endPhotoHold} onPointerLeave={endPhotoHold}
        onContextMenu={event => { event.preventDefault(); if (!gallerySelection) selectPhoto(scan.id); }}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') heldPhoto.current = undefined; }}
        onClick={() => openScan(scan.id)}>
        <div className="scan-image"><BlobImage blob={scan.thumbnail ?? scan.blob} alt={`Scanned card ${count - index}`} loading="lazy" draggable={false} /><span aria-hidden="true">{picked !== false && <Check size={12} />}</span></div>
        <span className="scan-name">{photoTimestamp(scan.capturedAt)}</span><span className="scan-meta">{scan.width && scan.height ? `${scan.width} × ${scan.height}` : 'JPEG'}</span>
      </button>;
    })}</div> : <div className="gallery-empty"><div className="empty-icon"><Images size={26} strokeWidth={1.5} /></div><strong>Your collection starts here</strong><p>Saved photos appear here.</p></div>}
    {s.attempts.length > 0 && <div className="attempts">
      <h3>Retained photos</h3>
      {s.attempts.map(photo => <div className="attempt" key={photo.id}>
        <OriginalPhoto id={photo.id} load={s.original} />
        <div>
          <strong>Original photo</strong>
          <p>{s.storageIssue ? 'Browser storage is unavailable. Keep this page open to retry saving.' : 'Available to add to your batch or download.'}</p>
          <div className="attempt-buttons">
            <button disabled={editingDisabled || !!s.storageIssue || count >= quantity} onClick={() => void safe(() => s.keepOriginal(photo))}>Add to batch</button>
            <button onClick={() => void safe(async () => {
              const raw = await s.original(photo.id);
              if (!raw) throw new Error('Original photo is unavailable.');
              const url = URL.createObjectURL(raw);
              const anchor = document.createElement('a');
              anchor.href = url;
              anchor.download = filename(photo.capturedAt);
              anchor.click();
              setTimeout(() => URL.revokeObjectURL(url), 60000);
            })}>Save original</button>
            <button disabled={editingDisabled} onClick={() => void safe(() => s.discard(photo))}>Discard</button>
          </div>
        </div>
      </div>)}
    </div>}

  </>;
  const pauseAuto = () => {
    if (autoMode && busy) s.pause();
  };
  const openMenu = () => {
    pauseAuto();
    setShowMenu(true);
  };
  const openGallery = () => {
    if (busy) s.pause();
    setShowGallery(true);
  };
  const openFromMenu = (open: () => void) => { setShowMenu(false); open(); };
  const failedCount = s.attempts.length;
  const zoomContacts = useRef(new Map<number, { x: number; y: number }>());
  const gestureZoom = useRef(s.settings.zoom);
  useEffect(() => {
    if (s.cameraPhase === 'ready') return;
    zoomContacts.current.clear();
    s.zoomGesture(false);
  }, [s.cameraPhase]);
  const beginZoom = (event: PointerEvent<HTMLDivElement>) => {
    const contacts = zoomContacts.current;
    if (s.cameraPhase !== 'ready' || event.pointerType !== 'touch' || contacts.size >= 2) return;
    contacts.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (contacts.size === 1) {
      gestureZoom.current = s.settings.zoom;
      s.zoomGesture(true);
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const moveZoom = (event: PointerEvent<HTMLDivElement>) => {
    const contacts = zoomContacts.current;
    const previous = contacts.get(event.pointerId);
    if (!previous) return;
    const point = { x: event.clientX, y: event.clientY };
    contacts.set(event.pointerId, point);
    const other = [...contacts].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return;
    const oldDistance = Math.hypot(previous.x - other.x, previous.y - other.y);
    if (!oldDistance) return;
    const distance = Math.hypot(point.x - other.x, point.y - other.y);
    gestureZoom.current = Math.max(1, Math.min(3, gestureZoom.current * distance / oldDistance));
    s.setZoom(Math.round(gestureZoom.current * 100) / 100);
  };
  const finishZoom = (event: PointerEvent<HTMLDivElement>) => {
    if (!zoomContacts.current.delete(event.pointerId)) return;
    if (zoomContacts.current.size === 0) s.zoomGesture(false);
  };
  const snapped = s.countdown === 'snapped';
  const showCountdown = autoMode && s.cameraPhase === 'ready' && s.countdown !== null && !s.storageIssue
    && (s.session === 'scanning' || (s.session === 'complete' && snapped));
  const countdownDeadline = showCountdown && typeof s.countdown === 'number' ? s.countdown : null;
  const countdownFill = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const fill = countdownFill.current;
    if (countdownDeadline === null || !fill) return;
    const start = performance.now();
    const duration = Math.max(0, countdownDeadline - start);
    if (typeof fill.animate !== 'function') {
      fill.style.animation = `shutter-fill ${duration}ms linear both`;
      return () => { fill.style.removeProperty('animation'); };
    }
    const animation = fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration, fill: 'both' });
    animation.startTime = start;
    return () => animation.cancel();
  }, [countdownDeadline]);
  const waitLabel = s.settings.stabilityMs === 1000 ? '1 s' : `${s.settings.stabilityMs} ms`;
  let scannerStatus = 'Camera ready';
  if (s.session === 'complete') scannerStatus = 'Batch complete';
  else if (s.cameraPhase === 'requesting') scannerStatus = 'Opening camera';
  else if (s.cameraPhase === 'off') scannerStatus = 'Camera off';
  else if (s.storageIssue) scannerStatus = 'Waiting for storage';
  else if (!s.loaded) scannerStatus = 'Loading saved photos';
  else if (s.capturing) scannerStatus = 'Taking photo';
  else if (s.pending && batchReserved) scannerStatus = 'Batch captured · saving photos';
  else if (s.session === 'starting') scannerStatus = 'Preparing camera';
  else if (s.session === 'paused') scannerStatus = 'Scanning paused';
  else if (s.session === 'scanning') {
    if (!autoMode) scannerStatus = 'Manual · tap to take a photo';
    else if (showCountdown && !snapped) scannerStatus = 'Hold still';
    else if (s.reading?.awaitingNextCard) scannerStatus = 'Place the next card';
    else if (s.reading?.awaitingPlacement) scannerStatus = 'Place or move a card';
    else if (s.reading?.state === 'focusing') scannerStatus = 'Focusing';
    else if (s.reading?.state === 'moving') scannerStatus = 'Card moving';
    else scannerStatus = 'Place a card';
  }
  const ratio = s.cameraSize.width && s.cameraSize.height ? s.cameraSize.width / s.cameraSize.height : .75;
  const editName = () => { setNameDraft(s.batchName); setNameError(''); setShowName(true); };
  const saveName = () => {
    if (working || !s.loaded) return;
    setWorking(true);
    void s.renameBatch(nameDraft).then(() => setShowName(false)).catch(err => { setNameError(message(err)); s.setError(message(err)); }).finally(() => setWorking(false));
  };
  return <div className={s.settings.flipInterface ? 'interface-flipped' : undefined}>
    {imageFilter.definitions}
    <main className="scanner-screen" aria-label="Card scanner">
      <section className="scanner" aria-label="Scanner">
        <div className="scanner-toolbar">
          <button type="button" className="batch-name-trigger" aria-label="Edit batch name" title="Edit batch name" onClick={editName}><span>{s.batchName}</span><Pencil size={13} /></button>
          <div className="scanner-toolbar-actions">
            {s.cameraPhase === 'ready' && s.capabilities.torch && (
              <button type="button" className="scanner-toolbar-button flashlight-trigger" aria-label="Flashlight" aria-pressed={s.settings.torch} title="Flashlight" onClick={() => void s.control({ torch: !s.settings.torch })}>
                <Zap size={21} />
              </button>
            )}
            <button type="button" className="scanner-toolbar-button" aria-label="Flip Interface" title="Flip Interface" aria-pressed={s.settings.flipInterface}
              onClick={() => s.setSettings({ ...s.settings, flipInterface: !s.settings.flipInterface })}>
              <ArrowDownUp size={20} aria-hidden="true" />
            </button>
            <button type="button" className="scanner-toolbar-button" aria-label="Open menu" aria-haspopup="dialog" aria-expanded={showMenu} onClick={openMenu}>
              <Menu size={22} />{failedCount > 0 && <span className="menu-attention" aria-label={`${failedCount} scan${failedCount === 1 ? '' : 's'} need review`} />}
            </button>
          </div>
        </div>
        <div className={`viewfinder ${s.cameraSize.width ? 'has-camera' : ''}`}>
          <div className="camera-feed" style={{ width: `${Math.min(1, ratio / .75) * 100}%`, height: `${Math.min(1, .75 / ratio) * 100}%` }}
            onPointerDown={beginZoom} onPointerMove={moveZoom} onPointerUp={finishZoom}
            onPointerCancel={finishZoom} onLostPointerCapture={finishZoom}>
            <video ref={s.videoRef} style={{ filter: imageFilter.filter, transform: `scale(${s.settings.zoom})${s.settings.flipInterface ? ' rotate(180deg)' : ''}` }} playsInline muted autoPlay aria-label="Live camera preview" />
          </div>
          {!s.cameraSize.width && <div className="camera-placeholder"><ScanLine size={35} strokeWidth={1.25} /><p>{s.cameraPhase === 'requesting' ? 'Choose Allow to use your camera' : 'Enable your camera to begin'}</p></div>}
        </div>
        <div className={`auto-countdown${snapped ? ' is-snapped' : ''}`} hidden={!showCountdown} aria-hidden="true">
          <div ref={countdownFill} />
        </div>
        <div className="scanner-status">
          <span className={`session-state ${s.session === 'scanning' ? 'is-live' : ''} ${failedCount ? 'needs-attention' : ''}`} role="status"><i /><span>{scannerStatus}</span></span>
          <div className="scanner-counts">
            <span className="taken-count" aria-label={`${s.takenCount} photo${s.takenCount === 1 ? '' : 's'} taken`} title="Photos taken in this batch">
              <Camera size={14} aria-hidden="true" /><span>{s.takenCount}<small> taken</small></span>
            </span>
            <button type="button" className="scan-count" aria-haspopup="dialog" aria-expanded={showGallery} aria-label={`Open gallery, ${count} saved photos out of ${quantity}${s.pending > 0 ? `, ${s.pending} processing` : ''}`} onClick={openGallery}>
              <Images size={14} aria-hidden="true" />
              {s.pending > 0 && <LoaderCircle size={13} className="scan-count-spinner" aria-hidden="true" />}
              <span>{count}<span> / {quantity}</span></span>
            </button>
          </div>
        </div>
        <div className="capture-mode-row"><div className="capture-modes" role="group" aria-label="Capture mode"><button aria-pressed={autoMode} onClick={() => s.setCaptureMode('auto')}>Auto</button><button aria-pressed={!autoMode} onClick={() => s.setCaptureMode('manual')}>Manual</button></div></div>
        {s.cameraPhase !== 'ready' ? <button className="button primary scan-action" disabled={s.cameraPhase === 'requesting'} onClick={() => void s.connectCamera()}><Camera size={19} />{s.cameraPhase === 'requesting' ? 'Requesting camera…' : 'Enable camera'}</button> : !autoMode && s.session !== 'complete' ? <button className="button primary scan-action" disabled={!s.loaded || s.session === 'starting' || !!s.storageIssue || s.capturing || batchReserved} onClick={() => void s.takePhoto(target)}><Camera size={19} />{s.session === 'starting' ? 'Preparing…' : 'Take photo'}</button> : s.session === 'scanning' ? <button className="button primary scan-action" onClick={s.pause}><Pause size={18} fill="currentColor" />Pause scanning</button> : <button className="button primary scan-action" disabled={!s.loaded || s.session === 'starting' || s.session === 'complete' || batchReserved} onClick={() => void s.start(target)}>
          {s.session === 'complete' ? <CheckCheck size={19} /> : <Play size={18} fill="currentColor" />}
          {s.session === 'complete' ? 'Batch complete' : !s.loaded ? (s.storageIssue ? 'Storage unavailable' : 'Loading saved scans…') : s.session === 'starting' ? 'Preparing…' : s.batch ? 'Resume scanning' : 'Start scanning'}
        </button>}
        <div className="scanner-ad-space" aria-hidden="true" />
        {s.error && <div className="scanner-error"><TriangleAlert size={16} aria-hidden="true" /><p>{s.error}{s.session === 'scanning' && ' Scanning has not been paused.'}{failedCount > 0 && ' Retained originals are in the Gallery.'}</p><button className="icon-button" onClick={() => s.setError('')} aria-label="Dismiss error"><X size={16} /></button></div>}
        {s.openBrowserSuggested && <a className="camera-browser-link" href={new URL(import.meta.env.BASE_URL, location.origin).href} target="_blank" rel="noopener noreferrer">Open scanner in Safari or Chrome <ArrowRight size={14} /></a>}
        {import.meta.env.DEV && new URLSearchParams(location.search).get('test-camera') === '1' && <div className="test-camera-controls"><small>Synthetic test camera · development only</small><button className="button outline" disabled={s.session !== 'scanning'} onClick={() => window.dispatchEvent(new Event('test-card-slide'))}>Slide test card</button><button className="button outline" disabled={s.cameraPhase !== 'ready'} onClick={() => window.dispatchEvent(new Event('test-card-invalid'))}>Blank test frame</button><button className="button outline" disabled={s.cameraPhase !== 'ready'} onClick={() => window.dispatchEvent(new Event('test-card-silver'))}>Use silver border</button><button className="button outline" disabled={s.session !== 'scanning'} onClick={() => window.dispatchEvent(new Event('test-card-feed'))}>Feed 9 cards · one per second</button></div>}
      </section>
    </main>

    {showName && <Dialog title="Edit batch name" close={() => setShowName(false)}><div className="confirm-content"><label className="select-setting batch-name-field" htmlFor="batch-name">Batch name<input id="batch-name" autoFocus maxLength={100} enterKeyHint="done" value={nameDraft} onChange={event => setNameDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); saveName(); } }} /></label><p className="setting-hint">Your custom name carries over to the next batch. Clear it to use automatic numbering.</p>{nameError && <p className="name-error" role="alert">{nameError}</p>}</div><div className="dialog-footer"><button className="button outline" onClick={() => setShowName(false)}>Cancel</button><button className="button dark" disabled={working || !s.loaded} onClick={saveName}>Save name</button></div></Dialog>}

    {showMenu && <Dialog title="Menu" close={() => setShowMenu(false)}>
      <nav className="menu-list" aria-label="Scanner menu">
        <button onClick={() => openFromMenu(openBatch)}><Layers3 size={20} /><span>Batch Settings<small>{count} / {quantity} cards scanned</small></span><ChevronRight size={17} /></button>
        <button onClick={() => openFromMenu(openGallery)}><Images size={20} /><span>Gallery<small>{failedCount ? `${failedCount} need review` : `${count} saved`}</small></span><ChevronRight size={17} /></button>
        <button onClick={() => openFromMenu(() => { setZoomIntervalDraft(undefined); setShowSettings(true); })}><Settings2 size={20} /><span>Settings</span><ChevronRight size={17} /></button>
        <button onClick={() => openFromMenu(() => setShowHelp(true))}><CircleHelp size={20} /><span>Scanning guide</span><ChevronRight size={17} /></button>
        {feedbackEndpoint && <button onClick={() => openFromMenu(() => setShowFeedback(true))}><MessageSquare size={20} /><span>Send feedback</span><ChevronRight size={17} /></button>}
        {s.cameraSize.width > 0 && <>
          <div className="menu-divider" />
          {!autoMode && s.session === 'scanning' && <button onClick={() => openFromMenu(s.pause)}><Pause size={18} /><span>Pause scanning</span><ChevronRight size={17} /></button>}
          <button onClick={() => openFromMenu(s.stop)}><Square size={18} /><span>Stop camera</span><ChevronRight size={17} /></button>
        </>}
      </nav>
      <div className="menu-footer">
        {exportButton()}
        <a className="button outline kofi-button" href="https://ko-fi.com/jernitcg" target="_blank" rel="noopener noreferrer">
          <Coffee size={16} aria-hidden="true" />Support on Ko-fi
        </a>
        {busy && <p className="setting-hint">Pause scanning to edit images.</p>}
      </div>
    </Dialog>}

    {showFeedback && feedbackEndpoint && <Dialog title="Send feedback" close={() => setShowFeedback(false)}>
      <FeedbackForm endpoint={feedbackEndpoint} close={() => setShowFeedback(false)} />
    </Dialog>}

    {showBatch && <Dialog title="Batch Settings" close={() => setShowBatch(false)}>
      <div className="batch-content">
        <button className="edit-name-link" onClick={editName}><Pencil size={14} />Edit batch name<span>{s.batchName}</span></button>
        <p className="field-label">Cards per batch</p>
        <p className="setting-hint">Scanning stops at this number. Tap a number or enter your own and tap Save size.</p>
        <div className="quantity-options">{[10, 25, 50, 100].map(q => <button key={q} disabled={sizeDisabled || q < minimumQuantity} aria-pressed={quantity === q} className={quantity === q ? 'selected' : ''} onClick={() => void changeBatchSize(q)}>{q}</button>)}</div>
        <form className="custom-quantity" noValidate onSubmit={event => { event.preventDefault(); void changeBatchSize(Number(quantityDraft)); }}>
          <label htmlFor="batch-quantity">Custom size</label>
          <input id="batch-quantity" type="number" inputMode="numeric" min={minimumQuantity} max={maxBatchTarget} step="1" value={quantityDraft} disabled={sizeDisabled} aria-invalid={!!quantityError} onChange={event => { setQuantityDraft(event.target.value); setQuantityError(''); }} />
          <button type="submit" className="button outline" disabled={sizeDisabled}>Save size</button>
        </form>
        {quantityError && <p className="name-error" role="alert">{quantityError}</p>}
        <div className="progress-heading"><span>{count} / {quantity} cards scanned</span><span>{Math.round(progress)}%</span></div>
        <div className="progress-track" role="progressbar" aria-label="Batch progress" aria-valuemin={0} aria-valuemax={quantity} aria-valuenow={count}><div style={{ width: `${progress}%` }} /></div>
        {s.pending > 0 && <p className="setting-hint batch-hint">Let your photos finish saving before you change the batch size.</p>}
        {s.notice && <p className="setting-hint batch-hint">{s.notice}</p>}
      </div>
      <div className="dialog-footer batch-actions">{newBatchButton()}{exportButton()}</div>
    </Dialog>}

    {showGallery && <Dialog title="Gallery" close={closeGallery} wide>
      <div className="gallery-heading">
        <p>{count} saved{busy ? ' · pause to edit' : ''}{!gallerySelection && count > 0 && <small>Touch and hold a photo to select it.</small>}</p>
        <div className="gallery-actions">
          {gallerySelection
            ? <button type="button" className="button outline" onClick={() => setGallerySelection(undefined)}>Done</button>
            : <>{newBatchButton()}{exportButton()}</>}
        </div>
      </div>
      {gallery()}
      {gallerySelection && <div className="dialog-footer gallery-selection-footer">
        <p role="status">{selectedCount} selected</p>
        <div className="gallery-actions">
          <button type="button" className="button outline" onClick={() => setGallerySelection(new Set(selectedCount === count ? [] : galleryScans.map(scan => scan.id)))}>
            {selectedCount === count ? 'Deselect all' : 'Select all'}
          </button>
          <button type="button" className="button danger-outline" disabled={!selectedCount || editingDisabled} onClick={() => requestDelete([...gallerySelection])}>
            <Trash2 size={16} />Delete selected
          </button>
        </div>
      </div>}
    </Dialog>}

    {showSettings && <Dialog title="Settings" close={() => setShowSettings(false)}><div className="settings-content simple-settings">
      <p className="dialog-intro">This browser saves your settings automatically.</p>
      <Toggle label="Dark mode" hint="Use a black background with light text." checked={theme.dark} onChange={theme.setDark} />
      <div className="auto-zoom">
        <Toggle label="Auto zoom" hint="Zoom out after a set number of photos. Pinch to zoom in first." checked={s.settings.autoZoom} onChange={autoZoom => s.setSettings({ ...s.settings, autoZoom })} />
        <details className="auto-zoom-settings">
          <summary><span>Auto zoom settings</span><ChevronRight size={18} /></summary>
          <div>
            <label className="select-setting">Photos between zoom changes
              <input type="number" inputMode="numeric" min={1} max={maxBatchTarget} step={1} value={zoomIntervalDraft ?? s.settings.autoZoomInterval}
                onChange={event => {
                  setZoomIntervalDraft(event.currentTarget.value);
                  const interval = event.currentTarget.valueAsNumber;
                  if (validBatchTarget(interval)) s.setSettings({ ...s.settings, autoZoomInterval: interval });
                }}
                onBlur={() => setZoomIntervalDraft(undefined)}
                onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
            </label>
            <Setting label="Zoom out amount" value={`${s.settings.autoZoomOutPercent}%`} hint="100% zooms all the way out. Smaller amounts move partway toward the widest view.">
              <div className="zoom-out-controls">
                <input aria-label="Zoom out amount" aria-valuetext={`${s.settings.autoZoomOutPercent}%`} type="range" min="1" max="100" step="1"
                  value={s.settings.autoZoomOutPercent} onChange={event => {
                    const amount = event.currentTarget.valueAsNumber;
                    if (!validZoomOutPercent(amount)) return;
                    setZoomOutDraft(undefined);
                    s.setSettings({ ...s.settings, autoZoomOutPercent: amount });
                  }} />
                <div className="zoom-out-value">
                  <input aria-label="Zoom out amount percentage" type="number" inputMode="numeric" min="1" max="100" step="1"
                    value={zoomOutDraft ?? s.settings.autoZoomOutPercent} aria-invalid={zoomOutInvalid} aria-describedby={zoomOutInvalid ? 'zoom-out-error' : undefined}
                    onChange={event => {
                      setZoomOutDraft(event.currentTarget.value);
                      const amount = event.currentTarget.valueAsNumber;
                      if (validZoomOutPercent(amount)) s.setSettings({ ...s.settings, autoZoomOutPercent: amount });
                    }}
                    onBlur={() => setZoomOutDraft(undefined)}
                    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
                  <span aria-hidden="true">%</span>
                </div>
              </div>
              {zoomOutInvalid && <p id="zoom-out-error" className="name-error" role="alert">Enter a whole number from 1 to 100.</p>}
            </Setting>
          </div>
        </details>
      </div>
      <Setting label="Wait before each photo" value={waitLabel} hint="Set how long a card must stay still in Auto. The green bar fills during this wait.">
        <input aria-label="Wait before each photo" aria-valuetext={waitLabel} type="range" min="0" max={photoWaitTimes.length - 1} step="1" list="photo-wait-stops" value={photoWaitTimes.indexOf(s.settings.stabilityMs)} onChange={event => s.setSettings({ ...s.settings, stabilityMs: photoWaitTimes[event.currentTarget.valueAsNumber] })} />
        <datalist id="photo-wait-stops">{photoWaitTimes.map((wait, index) => <option key={wait} value={index} />)}</datalist>
      </Setting>
      <Toggle label="Sounds" hint="Get sound alerts when a photo is taken, the batch is full, the app needs time to save photos, or an error occurs." checked={!s.settings.muted} onChange={v => s.setSettings({ ...s.settings, muted: !v })} />
      {!s.settings.muted && <>
        <Setting label="Volume" value={`${Math.round(s.settings.volume * 100)}%`} hint="Use the buttons below to test the volume."><input aria-label="Sound volume" type="range" min="0" max="1" step="0.05" value={s.settings.volume} onChange={e => s.setSettings({ ...s.settings, volume: +e.target.value })} /></Setting>
        <div className="sound-previews" role="group" aria-label="Preview sounds"><button className="button outline" onClick={() => void s.testSound()}><Volume2 size={16} />Photo sound</button><button className="button outline" onClick={() => void s.testErrorSound()}><Volume2 size={16} />Error sound</button></div>
      </>}
      <details className="advanced-settings"><summary><span>Advanced settings<small>Camera, photo quality, and motion controls</small></span><ChevronRight size={18} /></summary><div>
        <button type="button" className="button outline image-adjustment-trigger" disabled={!s.loaded} onClick={() => { if (busy) s.pause(); setShowImageAdjustments(true); }}>Image Adjustments</button>
        {busy && <div className="settings-pause-note"><p>Pause scanning to change these settings.</p><button className="button outline" onClick={s.pause}><Pause size={16} />Pause scanning</button></div>}
        <h3><Focus size={16} /> Photos</h3>
        <Setting label="Ignore small movements" value={`${movementTolerance} / 100`} hint="Fine-tune Auto movement tolerance from 99% at 0 to 100% at 100. Higher values ignore more movement.">
          <div className="range-with-labels">
            <button type="button" className="icon-button movement-step" aria-label="Ignore less movement" disabled={busy || movementTolerance === 0} onClick={() => setMovementTolerance(movementTolerance - 1)}><Minus size={18} aria-hidden="true" /></button>
            <input aria-label="Ignore small movements" aria-valuetext={`${movementTolerance} out of 100`} disabled={busy} type="range" min="0" max="100" step="1" value={movementTolerance} onChange={event => setMovementTolerance(event.currentTarget.valueAsNumber)} />
            <button type="button" className="icon-button movement-step" aria-label="Ignore more movement" disabled={busy || movementTolerance === 100} onClick={() => setMovementTolerance(movementTolerance + 1)}><Plus size={18} aria-hidden="true" /></button>
          </div>
        </Setting>
        <label className="select-setting">Photo quality
          <select aria-label="Photo quality" disabled={busy} value={s.settings.quality} onChange={e => s.setSettings({ ...s.settings, quality: +e.target.value })}>
            {photoQualities.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <small>Lowest saves smaller files. Best keeps the most detail. Balanced is in between.</small>
        </label>
        <h3><Camera size={16} /> Camera</h3>
        {s.devices.length > 1 && <label className="select-setting">Choose a camera
          <select disabled={busy || s.pending > 0} value={s.settings.cameraId} onChange={e => void s.switchCamera(e.target.value)}><option value="">Automatic rear camera</option>{s.devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}</select>
          <small>Choose a specific camera or let the app pick a rear camera.</small>
        </label>}
        <label className="select-setting">Camera resolution
          <select disabled={busy || s.cameraSize.width > 0} value={s.settings.resolution} onChange={e => s.setSettings({ ...s.settings, resolution: +e.target.value })}>
            <option value={1920}>Standard (1920 px)</option>
            <option value={2560}>High (2560 px)</option>
            <option value={3840}>Highest (3840 px)</option>
          </select>
          <small>Higher resolutions can capture more detail if your camera supports them. Choose Stop camera in the menu before changing this setting, then tap Enable camera.</small>
        </label>
        <Toggle label="Alternate manual photo method" hint="Try this if tapping Take photo in Manual mode fails." checked={s.settings.useImageCapture} disabled={busy} onChange={v => s.setSettings({ ...s.settings, useImageCapture: v })} />
        <h3><ArrowDownToLine size={16} /> Add to your home screen</h3><p className="setting-hint">On iPhone, open Safari’s Share menu and tap Add to Home Screen. On Android, look for Install app in your browser’s menu.</p>{installPrompt && <button className="button outline install-scanner" onClick={() => { void installPrompt.prompt(); setInstallPrompt(undefined); }}>Install app</button>}
      </div></details>
      <p className="setting-hint settings-reset-hint">Reset settings restores the original settings and keeps your saved photos.</p>
    </div><div className="dialog-footer"><button className="button outline" disabled={!s.loaded || busy || s.capturing || working || s.cameraPhase === 'requesting'} title={busy ? 'Pause scanning to reset settings' : 'Restore defaults and keep your photos'} onClick={() => void safe(async () => { await s.resetSettings(); setZoomIntervalDraft(undefined); setZoomOutDraft(undefined); theme.setDark(window.matchMedia('(prefers-color-scheme: dark)').matches); })}>Reset settings</button><button className="button dark" onClick={() => setShowSettings(false)}>Done</button></div></Dialog>}
    {showImageAdjustments && <Dialog title="Image Adjustments" className="image-adjustment-dialog" close={() => setShowImageAdjustments(false)}>
      <ImageAdjustments values={s.settings} source={s.videoRef.current} cameraReady={s.cameraPhase === 'ready'} requesting={s.cameraPhase === 'requesting'} zoom={s.settings.zoom} flipped={s.settings.flipInterface} loaded={s.loaded} cameraError={s.error}
        enable={() => void s.connectCamera()} cancel={() => setShowImageAdjustments(false)} save={values => { s.setSettings({ ...s.settings, ...values }); setShowImageAdjustments(false); }} />
    </Dialog>}
    {showHelp && <Dialog title="Scanning guide" close={() => setShowHelp(false)}>
      <div className="guide-content">
        <div className="guide-step">
          <h3>Set up the camera</h3>
          <p>Tap <strong>Enable camera</strong> if needed and allow camera access when asked. Keep your phone steady above a plain surface with the card face up. Pinch to zoom and keep the whole card in view.</p>
        </div>
        <div className="guide-step">
          <h3>Choose a batch size</h3>
          <p>In the menu, open <strong>Batch Settings</strong> and choose how many cards to scan before the app stops. To name the batch, tap its name above the camera view.</p>
        </div>
        <div className="guide-step">
          <h3>Take photos in Auto or Manual</h3>
          <p>In <strong>Auto</strong>, tap <strong>Start scanning</strong>, then place a card. If a card is already in view, lift and replace it or move it slightly. Keep it still while <strong>Focusing</strong> is shown. The green bar fills once the view is sharp and still, then the app takes a photo. After resuming, place or move the next card.</p>
          <p>For the next photo, remove the card and place another, or place a new card directly on top. Both methods work automatically. Keep the card still until the photo is taken.</p>
          <p>In <strong>Manual</strong>, tap <strong>Take photo</strong> for each card.</p>
        </div>
        <div className="guide-step">
          <h3>Review and download your photos</h3>
          <p><strong>Taken</strong> shows how many photos you have captured in this batch, including photos still processing. The count beside the gallery icon shows saved photos. Tap that count to open the <strong>Gallery</strong>. Capture pauses so you can review or delete photos in either mode. Opening the menu also pauses Auto. To continue in Auto, return to the camera and tap <strong>Resume scanning</strong>.</p>
          <p>After your first photo saves, you can choose <strong>Export ZIP</strong> from the menu or Gallery at any time. The app pauses scanning and finishes saving your photos. Tap <strong>Download ZIP</strong> to save them in one file.</p>
        </div>
        <div className="guide-callout"><ShieldCheck size={18} /><p>Your photos are saved in this browser. Download the ZIP before starting a new batch or clearing browser data.</p></div>
      </div>
      <div className="dialog-footer"><button className="button primary" onClick={() => setShowHelp(false)}>Done</button></div>
    </Dialog>}
    {clearPrompt && <Dialog key={clearPrompt === 'manual' ? 'manual' : 'download'} title="Start a fresh batch?" close={() => setClearPrompt(undefined)}>
      <div className="confirm-content">
        <p>{clearPrompt === 'manual' ? 'Download your ZIP first if you want to keep these photos.' : 'Check that your ZIP finished downloading before clearing the batch.'}</p>
        {s.pending > 0 && <p>Wait for your photos to finish saving before starting a new batch.</p>}
        <p>Starting fresh deletes this batch’s {count} saved images and {s.attempts.length} retained captures from this device.</p>
        {clearPrompt === 'manual' && exportButton()}
      </div>
      <div className="dialog-footer">
        <button className="button outline" onClick={() => setClearPrompt(undefined)}>Keep batch</button>
        <button className="button danger" disabled={editingDisabled} onClick={() => void safe(async () => { await s.clear(); setExportOpen(false); setClearPrompt(undefined); setShowBatch(false); closeGallery(); setShowMenu(false); })}><Trash2 size={15} /> Delete & start new</button>
      </div>
    </Dialog>}
    {exportOpen && s.batch && <BatchExport batch={s.batch} scans={s.scans} saving={s.pending > 0} disabled={editingDisabled} close={() => setExportOpen(false)} completed={() => { setExportOpen(false); setClearPrompt('download'); }} />}
    {active && <Dialog title={photoTimestamp(active.capturedAt)} close={() => setSelected(undefined)} wide>
      <PhotoViewer photoId={active.id} src={reviewedPhoto?.url} flipped={s.settings.flipInterface} onSwipe={movePhoto} />
      <div className="review-meta"><span>{active.width && active.height ? `${active.width} × ${active.height} · JPEG` : 'JPEG'}</span></div>
      <div className="dialog-footer review-actions">
        <button className="icon-button" aria-label="Previous card" disabled={activeIndex === 0} onClick={() => movePhoto(-1)}><ArrowLeft size={20} /></button>
        <button className="button outline" disabled={editingDisabled || active !== requestedPhoto} onClick={() => void safe(async () => s.updateScan(await rotateScan(active)))}><RotateCw size={16} /> Rotate 180°</button>
        <button className="button danger-outline" disabled={editingDisabled || active !== requestedPhoto} onClick={() => requestDelete([active.id])}><Trash2 size={16} /> Delete</button>
        <button className="icon-button" aria-label="Next card" disabled={activeIndex === count - 1} onClick={() => movePhoto(1)}><ArrowRight size={20} /></button>
      </div>
    </Dialog>}
    {deleteIds && <Dialog title={deleteIds.length === 1 ? 'Delete this scan?' : `Delete ${deleteIds.length} photos?`} close={() => { if (!working) setDeleteIds(undefined); }}>
      <div className="confirm-content">
        <p>Resume scanning to fill the open batch slots.</p>
        {deleteError && <p className="name-error" role="alert">{deleteError}</p>}
      </div>
      <div className="dialog-footer">
        <button className="button outline" disabled={working} onClick={() => setDeleteIds(undefined)}>{deleteIds.length === 1 ? 'Keep image' : 'Keep photos'}</button>
        <button className="button danger" disabled={editingDisabled} onClick={() => void confirmDelete()}>{deleteIds.length === 1 ? 'Delete image' : `Delete ${deleteIds.length} photos`}</button>
      </div>
    </Dialog>}
    {s.alert && <ScannerAlertBanner key={s.alert.id} alert={s.alert} />}
  </div>;
}
function Setting({ label, value, hint, children }: { label: string; value?: string; hint?: string; children: ReactNode }) {
  return <div className="setting"><div><label>{label}</label>{value && <span>{value}</span>}</div>{children}{hint && <p className="setting-hint">{hint}</p>}</div>;
}
function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="toggle-setting"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><i /></label>;
}
