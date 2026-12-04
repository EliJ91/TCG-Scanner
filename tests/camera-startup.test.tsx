// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { CameraAccessError } from '../src/core/camera-access';
import * as exportTools from '../src/core/export';
import { cacheBatchName, cachedBatchName } from '../src/core/preferences';
import { defaults, photoTimestamp, type Settings } from '../src/core/types';
import { CardPresenceDetector, previewHeight, previewWidth } from '../src/core/card-presence';
import { coveredCard, emptyFrame, flickeringFrame, illustratedCard, lowContrastCard, noisySurface, obstructedFrame, printedCard, sensorNoise, shadowedSurface, shiftedFrame, softenedFrame } from './card-frame';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), settings: vi.fn(), saveBatch: vi.fn(), create: vi.fn(), rename: vi.fn(),
  resize: vi.fn(), clear: vi.fn(), deleteScans: vi.fn(),
  accept: vi.fn(), getAttempt: vi.fn(),
  start: vi.fn(), stop: vi.fn(), zoom: vi.fn(), capture: vi.fn(),
  control: vi.fn(), lock: vi.fn(), focus: vi.fn(), capabilities: {} as {torch?:boolean;exposureMode?:string[];focusMode?:string[];focusDistance?:{min:number;max:number;step:number}},
  unlock: vi.fn(), error: vi.fn(), success: vi.fn(), complete: vi.fn(), queueFull: vi.fn(),
  lost: undefined as ((reason: string) => void) | undefined,
  focusDistance: undefined as number | undefined,
}));
vi.mock('../src/core/storage', () => ({ storage: {
  load: mocks.load, settings: mocks.settings, saveBatch: mocks.saveBatch, create: mocks.create,
  renameBatch: mocks.rename, accept: mocks.accept, getAttempt: mocks.getAttempt,
  resizeBatch: mocks.resize, clear: mocks.clear, deleteScans: mocks.deleteScans,
} }));
vi.mock('../src/core/camera', () => ({ Camera: class {
  stream?: { active: boolean }; get capabilities() { return mocks.capabilities; }
  constructor(_video: HTMLVideoElement, lost: (reason: string) => void) { mocks.lost = lost; }
  start = async (...args: unknown[]) => { const info = await mocks.start(...args); this.stream = { active: true }; return info; };
  stop = () => { mocks.stop(); this.stream = undefined; };
  setZoom = mocks.zoom; capture = mocks.capture;
  control = mocks.control; lock = mocks.lock; focus = mocks.focus;
  get focusDistance() { return mocks.focusDistance; }
} }));
vi.mock('../src/core/audio', () => ({ ScannerAudio: class { unlock = mocks.unlock; error = mocks.error; success = mocks.success; complete = mocks.complete; queueFull = mocks.queueFull; } }));

let root: Root, container: HTMLDivElement;
const loaded = { batch: undefined, scans: [], attempts: [], settings: undefined, nextBatchNumber: 1 };
function button(label: string) {
  const element = [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  expect(element, 'Button ' + label).toBeDefined(); return element!;
}
async function renderApp() { await act(async () => root.render(<App />)); }
async function click(label: string) { await act(async () => button(label).click()); }
async function startAutoPreview(stabilityMs: number, initial: Uint8Array, flipInterface = false, options: {
  settings?: Partial<Settings> & { stackCards?: boolean };
  warmup?: boolean;
  cameraIdleMs?: number;
  videoFrames?: boolean;
} = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', vi.fn(callback => { frame = callback; return 1; }));
  const pixels = new Uint8ClampedArray(initial.length * 16);
  function scene(values: Uint8Array) {
    for (let y = 0; y < previewHeight * 2; y++) {
      for (let x = 0; x < previewWidth * 2; x++) {
        const index = (y * previewWidth * 2 + x) * 4;
        const value = values[Math.floor(y / 2) * previewWidth + Math.floor(x / 2)];
        pixels[index] = pixels[index + 1] = pixels[index + 2] = value;
      }
    }
  }
  const startingFrame = options.warmup === false ? initial : emptyFrame();
  scene(startingFrame);
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: pixels }) } as unknown as CanvasRenderingContext2D);
  localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, stabilityMs, flipInterface, ...options.settings }));
  await renderApp();
  const video = container.querySelector('video')!;
  Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 }, readyState: { value: 4 } });
  if (options.videoFrames) {
    video.requestVideoFrameCallback = vi.fn(callback => { frame = now => callback(now, {} as VideoFrameCallbackMetadata); return 1; });
    video.cancelVideoFrameCallback = vi.fn();
  }
  if (options.cameraIdleMs) await act(async () => vi.advanceTimersByTimeAsync(options.cameraIdleMs!));
  await click('Start scanning');
  const tick = (ms = 0, values?: Uint8Array) => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    if (values) { scene(values); video.currentTime += 0.033; }
    frame(performance.now());
  });
  // Other scenarios start after the camera's initial exposure-settling window.
  if (options.warmup !== false) {
    await tick(0, startingFrame);
    await tick(33, startingFrame);
    await tick(33, startingFrame);
    await act(async () => vi.advanceTimersByTimeAsync(184));
    scene(initial);
    video.currentTime = 0;
  }
  return { tick, scene, video };
}
async function input(selector: string, value: string) {
  await act(async () => {
    const element = container.querySelector(selector) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  mocks.capabilities={}; mocks.control.mockResolvedValue(undefined); mocks.lock.mockResolvedValue(undefined); mocks.focus.mockResolvedValue(2);
  mocks.focusDistance = undefined;
  mocks.load.mockResolvedValue(loaded); mocks.settings.mockResolvedValue(undefined); mocks.saveBatch.mockResolvedValue(undefined);
  mocks.start.mockResolvedValue({ width: 1280, height: 720 }); mocks.unlock.mockResolvedValue(true);
  mocks.capture.mockImplementation(async (_alternate, _quality, frameCopied) => {
    frameCopied();
    return { blob: new Blob(['source'], { type: 'image/jpeg' }), width: 1280, height: 720 };
  });
  mocks.getAttempt.mockResolvedValue(undefined);
  mocks.accept.mockResolvedValue(undefined); mocks.rename.mockResolvedValue(undefined);
  mocks.resize.mockResolvedValue(undefined); mocks.clear.mockResolvedValue(undefined);
  mocks.deleteScans.mockResolvedValue(undefined);
  mocks.create.mockImplementation(async (target, name) => ({id:'test-batch',number:1,name:name || 'Batch#001',target,createdAt:Date.now(),status:'paused',nextOrdinal:0}));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Lifecycle tests drive frame callbacks explicitly; motion timing has its own suite.
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 0)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false })) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: vi.fn().mockResolvedValue([]) } });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('batch ZIP downloads', () => {
  const zip = new Blob(['batch ZIP'], { type: 'application/zip' });

  async function openExport(count = 1, name = 'Batch#007') {
    const batch = { id: 'exported', number: 7, name, target: count + 1, createdAt: 1, status: 'paused', nextOrdinal: count };
    const scans = Array.from({ length: count }, (_, ordinal) => ({ id: `photo-${ordinal}`, batchId: batch.id, ordinal, blob: new Blob(['x'.repeat(ordinal + 1)]), width: 900, height: 1257 }));
    mocks.load.mockResolvedValueOnce({ ...loaded, batch, scans });
    await renderApp();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="Export ZIP, ${count} saved photos"]`)!.click());
  }

  it.each(['Batch#007','Trade night'])('downloads the prepared ZIP using the existing batch name with no export rename control (%s)', async name => {
    let finishZip!: (blob: Blob) => void;
    const build = vi.spyOn(exportTools, 'createZip').mockImplementationOnce(() => new Promise(resolve => { finishZip = resolve; }));
    const download = vi.spyOn(exportTools, 'downloadArchive').mockImplementation(() => {});
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, galleryNewestFirst: true }));
    await openExport(12,name);
    expect(build.mock.calls[0][0]).toHaveLength(12);
    expect(build.mock.calls[0]).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).not.toHaveProperty('galleryNewestFirst');
    expect(button('Download ZIP').disabled).toBe(true);
    expect(container.querySelector('dialog[open] input')).toBeNull();
    expect(container.querySelector('.archive-preview')?.textContent).toBe(`${name}.zip`);
    await act(async () => finishZip(zip));
    await act(async () => {
      button('Download ZIP').click();
      expect(download).toHaveBeenCalledOnce();
    });
    expect(download.mock.calls[0][0]).toMatchObject({ name: `${name}.zip`, type: 'application/zip', size: zip.size });
    expect(build).toHaveBeenCalledOnce();
    expect(mocks.rename).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Check that your ZIP finished downloading');
    expect(mocks.clear).not.toHaveBeenCalled();
    await click('Keep batch');
    expect(container.querySelector('.scan-count')?.textContent).toBe('12 / 13');
  });

  it('opens export during an unfinished manual batch and includes photos still saving', async () => {
    const build = vi.spyOn(exportTools, 'createZip').mockResolvedValueOnce(zip);
    const download = vi.spyOn(exportTools, 'downloadArchive').mockImplementation(() => {});
    await renderApp();
    await click('Manual');
    await click('Take photo');

    let finishSaving!: () => void;
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    await click('Take photo');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    const exportZip = container.querySelector<HTMLButtonElement>('[aria-label="Export ZIP, 1 saved photos"]')!;
    expect(exportZip.disabled).toBe(false);
    await act(async () => exportZip.click());
    expect(button('Download ZIP').disabled).toBe(true);
    expect(build).not.toHaveBeenCalled();

    await act(async () => finishSaving());
    expect(build).toHaveBeenCalledOnce();
    expect(build.mock.calls[0][0]).toHaveLength(2);
    await click('Download ZIP');
    expect(download).toHaveBeenCalledOnce();
    await click('Keep batch');
    expect(container.querySelector('.scan-count')?.textContent).toBe('2 / 50');
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('allows retry after a download error and clears only after confirmation', async () => {
    vi.spyOn(exportTools, 'createZip').mockResolvedValueOnce(zip);
    const download = vi.spyOn(exportTools, 'downloadArchive')
      .mockImplementationOnce(() => { throw new Error('Download unavailable'); })
      .mockImplementation(() => {});
    await openExport();
    await click('Download ZIP');
    expect(container.textContent).toContain('Could not download the ZIP. Download unavailable');
    expect(container.textContent).not.toContain('Start a fresh batch?');
    expect(mocks.rename).not.toHaveBeenCalled();
    await click('Download ZIP');
    expect(download.mock.calls[1][0]).toMatchObject({ name: 'Batch#007.zip', type: 'application/zip', size: zip.size });
    expect(mocks.rename).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Check that your ZIP finished downloading');
    expect(mocks.clear).not.toHaveBeenCalled();
    await click('Delete & start new');
    expect(mocks.clear).toHaveBeenCalledWith('exported');
  });

});

describe('automatic camera preview independent from scanner initialization', () => {
  it('opens the camera on entry while IndexedDB is pending, without audio', async () => {
    mocks.load.mockReturnValue(new Promise(() => {})); await renderApp();
    expect(mocks.start).toHaveBeenCalledTimes(1); expect(button('Loading saved scans…').disabled).toBe(true);
    expect(mocks.unlock).not.toHaveBeenCalled();
  });
  it('merges a setting changed during startup with the saved preferences and restores camera controls', async () => {
    let finish!: (data: Omit<typeof loaded, 'settings'> & { settings: typeof defaults }) => void;
    mocks.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    mocks.capabilities = { torch: true, focusMode: ['manual', 'continuous'] };
    await renderApp();
    expect(mocks.control).toHaveBeenLastCalledWith({ torch: false });
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Settings');
    expect(container.textContent).not.toContain('Using Card Slinger');
    expect(container.textContent).not.toContain('Newest first');
    const autoZoom = [...container.querySelectorAll('label')].find(label => label.textContent?.startsWith('Auto zoom'))!;
    await act(async () => autoZoom.querySelector('input')!.click());
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).toEqual({ autoZoom: true });
    const saved = { ...defaults, torch: true, focusLocked: true, focusDistance: 2, zoom: 2, batchTarget: 25 };
    await act(async () => finish({ ...loaded, settings: saved }));
    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.control).toHaveBeenLastCalledWith({ torch: true });
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.zoom).toHaveBeenLastCalledWith(2);
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).toEqual({ ...defaults, torch: true, zoom: 2, batchTarget: 25, autoZoom: true });
  });
  it('still requests the camera after storage initialization fails', async () => {
    mocks.load.mockRejectedValue(new Error('Storage blocked')); await renderApp();
    expect(mocks.start).toHaveBeenCalledTimes(1); expect(container.textContent).toContain('Storage unavailable');
    expect(mocks.stop).not.toHaveBeenCalled();
  });
  it.each(['rejects','throws'])('keeps the preview when optional enumeration %s', async kind => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: kind==='throws' ? () => {throw new Error('Unsupported');} : vi.fn().mockRejectedValue(new Error('Unsupported')) } });
    await renderApp(); expect(button('Start scanning').disabled).toBe(false); expect(mocks.stop).not.toHaveBeenCalled();
  });
  it('offers a tap/direct-browser fallback when automatic permission is blocked', async () => {
    mocks.start.mockRejectedValueOnce(new CameraAccessError('blocked','This embedded browser blocks camera access.',true));
    await renderApp();
    const link = container.querySelector('.camera-browser-link') as HTMLAnchorElement;
    expect(link.textContent).toContain('Safari or Chrome'); expect(button('Enable camera').disabled).toBe(false);
    await click('Enable camera');
    expect(button('Start scanning').disabled).toBe(false); expect(container.querySelector('.camera-browser-link')).toBeNull();
  });
  it('lets a pending permission prompt finish after the page returns to focus', async () => {
    let hidden=false, allow!:(info:{width:number;height:number})=>void;
    vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);
    mocks.start.mockImplementationOnce(()=>new Promise(resolve=>{allow=resolve;}));
    await renderApp();
    await act(async()=>{hidden=true;document.dispatchEvent(new Event('visibilitychange'));});
    expect(mocks.stop).not.toHaveBeenCalled(); expect(button('Requesting camera…').disabled).toBe(true);
    await act(async()=>{hidden=false;document.dispatchEvent(new Event('visibilitychange'));allow({width:720,height:1280});});
    expect(button('Start scanning').disabled).toBe(false); expect(mocks.stop).not.toHaveBeenCalled();
  });
  it('stops a late camera grant in the background and retries only after focus returns', async () => {
    let allow!: (info: { width: number; height: number }) => void;
    mocks.start.mockImplementationOnce(() => new Promise(resolve => { allow = resolve; }));
    await renderApp();
    await act(async () => {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      window.dispatchEvent(new Event('blur'));
      allow({ width: 720, height: 1280 });
    });
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(button('Enable camera').disabled).toBe(false);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(mocks.start).toHaveBeenCalledOnce();
    await act(async () => {
      vi.mocked(document.hasFocus).mockReturnValue(true);
      window.dispatchEvent(new Event('focus'));
    });
    expect(mocks.start).toHaveBeenCalledTimes(2);
    expect(button('Start scanning').disabled).toBe(false);
  });
});

describe('manual capture, continuous errors, and batch naming', () => {
  it.each([false, true])('uses pinch zoom and ignores saved manual focus (flipped %s)', async flipInterface => {
    mocks.capabilities = { focusMode: ['manual', 'continuous'], focusDistance: { min: 0, max: 10, step: 1 } };
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, flipInterface, focusLocked: true, focusDistance: 3 }));
    await renderApp();
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(container.querySelector('.viewfinder input[type="range"], .focus-control')).toBeNull();
    const cameraFeed = container.querySelector<HTMLDivElement>('.camera-feed')!;
    const touch = (type: string, id: number, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 160 });
      Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: 'touch' } });
      cameraFeed.dispatchEvent(event);
    };
    await act(async () => {
      touch('pointerdown', 1, 100);
      touch('pointermove', 1, 120);
      touch('pointerdown', 2, 220);
      touch('pointermove', 2, 320);
    });
    expect(container.querySelector('video')?.style.transform).toBe(`scale(2)${flipInterface ? ' rotate(180deg)' : ''}`);
    expect(mocks.zoom).toHaveBeenLastCalledWith(2);
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).toMatchObject({ zoom: 2 });
    await act(async () => touch('pointermove', 2, 600));
    expect(mocks.zoom).toHaveBeenLastCalledWith(3);
    await act(async () => touch('pointermove', 2, 130));
    expect(mocks.zoom).toHaveBeenLastCalledWith(1);
    await act(async () => {
      touch('pointercancel', 1, 120);
      touch('lostpointercapture', 2, 130);
      touch('pointermove', 2, 500);
    });
    expect(mocks.zoom).toHaveBeenLastCalledWith(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderApp();
    expect(container.querySelector('video')?.style.transform).toBe(`scale(1)${flipInterface ? ' rotate(180deg)' : ''}`);
  });
  it('waits for every finger to leave the camera view before restarting auto capture', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(100, card);
    await tick();
    await tick(33, card);
    expect(container.querySelector('.auto-countdown:not([hidden])')).not.toBeNull();
    const touch = (type: string, id: number, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 160 });
      Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: 'touch' } });
      container.querySelector('.camera-feed')!.dispatchEvent(event);
    };
    await act(async () => {
      touch('pointerdown', 1, 100);
      touch('pointerdown', 2, 200);
      touch('pointermove', 2, 250);
    });
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(150, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    await act(async () => touch('pointerup', 1, 100));
    await tick(150, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    await act(async () => touch('pointercancel', 2, 250));
    await tick(33, card);
    await tick(33, card);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it('keeps the saved zoom and captures an off-center card after ignoring the retired auto zoom setting', async () => {
    const obstructed = obstructedFrame();
    const savedSettings = { autoAdjustZoom: true, zoom: 1.5 };
    const { tick } = await startAutoPreview(100, obstructed, false, { settings: savedSettings });
    await tick();
    await tick(220, obstructed);
    await tick(220, obstructed);
    expect(container.querySelector('.session-state')?.textContent).toBe('Place a card');
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).not.toHaveProperty('autoAdjustZoom');
    expect(mocks.capture).not.toHaveBeenCalled();
    const offCenter = printedCard(0, 248, 241, { left: 0, top: 0, right: 30, bottom: 55 });
    await tick(33, offCenter);
    await tick(33, offCenter);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(container.querySelector('video')?.style.transform).toBe('scale(1.5)');
  });
  it('zooms all the way out at 100% without scanning the same card again', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(100, card, false, {
      settings: { zoom: 2, autoZoom: true, autoZoomInterval: 1, autoZoomOutPercent: 100 },
    });
    await tick();
    await tick(33, card);
    await tick(100);
    expect(container.querySelector('video')?.style.transform).toBe('scale(1)');

    await tick(150, card);
    await tick(150, card);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it('detects a new stacked card in the first frame after an automatic zoom change', async () => {
    const first = printedCard(), second = printedCard(1, 0, 7);
    const { tick } = await startAutoPreview(100, first, false, {
      settings: { zoom: 2, autoZoom: true, autoZoomInterval: 1, autoZoomOutPercent: 50 },
    });
    await tick();
    await tick(33, first);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.zoom).toHaveBeenLastCalledWith(1.5);

    await tick(33, second);
    await tick(33, second);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    expect(mocks.zoom).toHaveBeenLastCalledWith(1.25);
  });
  it('pauses Auto when the scan count opens the gallery and waits for an explicit resume', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(100, card);
    await tick();
    await tick(33, card);
    expect(container.querySelector('.auto-countdown:not([hidden])')).not.toBeNull();
    await click('0 / 50');
    expect(container.querySelector('dialog[open] h2')?.textContent).toBe('Gallery');
    expect(container.textContent).toContain('Scanning paused');
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(150, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>('dialog[open] [aria-label="Close dialog"]')!.click());
    await tick(150, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    await click('Resume scanning');
    await tick();
    await tick(33, card);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledOnce();
  });
  it.each([
    { flipped: false, videoFrames: false }, { flipped: true, videoFrames: false },
    { flipped: false, videoFrames: true }, { flipped: true, videoFrames: true },
  ])('does not scan the unchanged starting background even when it looks like a card ($flipped, video frames $videoFrames)', async ({ flipped, videoFrames }) => {
    // A printed playmat can satisfy the appearance heuristic without a card.
    const background = printedCard(0, 180);
    expect(new CardPresenceDetector().detect(background)).toBe('card');
    const { tick } = await startAutoPreview(10, background, flipped, {
      settings: { sensitivity: 1 }, warmup: false, cameraIdleMs: 5000, videoFrames,
    });
    for (let i = 0; i < 16; i++) await tick(50, background);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(33, obstructedFrame());
    await tick(33, background);
    await tick(33, background);
    await tick(100, background);
    expect(mocks.capture).not.toHaveBeenCalled();
    const placed = printedCard(1, 180, 241, { left: 30, top: 12, right: 125, bottom: 108 });
    await tick(33, placed);
    await tick(33, placed);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  it('keeps a placement made during the Start warm-up when the preview is already settled', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(10, emptyFrame(), false, { warmup: false, cameraIdleMs: 5000 });
    await tick(0, emptyFrame());
    await tick(50, card);
    await tick(33, card);
    await tick(10);
    expect(mocks.capture).not.toHaveBeenCalled();
    await tick(160, card);
    await tick(33, card);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it('allows a card already visible before Start to be lifted and replaced in the same position', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(10, card, false, { warmup: false, cameraIdleMs: 5000 });
    for (let i = 0; i < 8; i++) await tick(50, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    await tick(33, emptyFrame());
    await tick(33, emptyFrame());
    await tick(33, card);
    await tick(33, card);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it('keeps removal and replacement scanning working when switching from Manual to Auto', async () => {
    const card = printedCard();
    const { tick } = await startAutoPreview(100, card);
    await click('Manual');
    await click('Take photo');
    expect(mocks.capture).toHaveBeenCalledOnce();
    await click('Auto');
    await tick(33, card);
    await tick(150, card);
    expect(mocks.capture).toHaveBeenCalledOnce();
    await tick(33, emptyFrame());
    await tick(33, emptyFrame());
    await tick(33, card);
    await tick(33, card);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])('ignores card-like startup frames and a noisy empty surface before capturing a real card (flipped %s)', async flipped => {
    const initial = printedCard();
    const { tick } = await startAutoPreview(10, initial, flipped, {
      warmup: false,
    });
    await tick();
    await tick(33, initial);
    await tick(10);
    expect(mocks.capture).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) await tick(50, noisySurface(i + 1));
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    await tick(33, initial);
    await tick(33, initial);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  it('starts a 10 ms countdown on confirmed stillness and cancels it when a fresh frame shows movement', async () => {
    const moved = printedCard(1, 0, 7);
    const imageAdjustments = { brightness: 50, contrast: 150, saturation: 150, gamma: 2 };
    const { tick, scene, video } = await startAutoPreview(10, printedCard(), true, { settings: imageAdjustments });
    await tick();
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(33, printedCard());
    expect(container.querySelector('.auto-countdown:not([hidden])')).not.toBeNull();
    await tick(9);
    expect(mocks.capture).not.toHaveBeenCalled();
    scene(moved);
    video.currentTime = .043;
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(23, moved);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(mocks.capture).toHaveBeenCalledWith(false, 1, expect.any(Function), true, imageAdjustments);
    expect(container.querySelector('.auto-countdown.is-snapped')).not.toBeNull();
  });
  it('cancels the Auto shutter when sharpness drops and waits for focus to settle again', async () => {
    const card = printedCard(), blurred = softenedFrame(card);
    expect(new CardPresenceDetector().detect(blurred)).toBe('card');
    const { tick, scene, video } = await startAutoPreview(10, card);
    await tick();
    await tick(33, card);
    await tick(9);
    scene(blurred);
    video.currentTime = 0.043;
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    await tick(33, blurred);
    await tick(100, blurred);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(container.querySelector('.session-state')?.textContent).toBe('Focusing');
    await tick(33, card);
    await tick(33, card);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  it.each([false,true])('finishes the photo countdown through light flicker and lens telemetry jitter (flipped %s)', async flipped => {
    const card = printedCard();
    mocks.focusDistance = 1;
    const { tick } = await startAutoPreview(200, flickeringFrame(card,0), flipped, { videoFrames: true });
    await tick();
    mocks.focusDistance = 1.0002;
    await tick(33, flickeringFrame(card,0.5));
    expect(container.querySelector('.auto-countdown:not([hidden])')).not.toBeNull();
    for (let frame = 1; frame <= 5; frame++) {
      mocks.focusDistance = 1 + (frame % 2 ? 0.0001 : -0.0002);
      await tick(40, flickeringFrame(card,frame));
    }
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  it('holds the Auto shutter while the camera reports a changing focus distance', async () => {
    mocks.focusDistance = 1;
    const card = printedCard();
    const { tick } = await startAutoPreview(10, card);
    await tick();
    await tick(33, card);
    mocks.focusDistance = 2;
    await tick(10);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(container.querySelector('.auto-countdown:not([hidden])')).toBeNull();
    mocks.focusDistance = 3;
    await tick(33, card);
    expect(mocks.capture).not.toHaveBeenCalled();
    await tick(33, card);
    await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it.each([false, true])('rearms after card removal during a slow encode and save (flipped %s)', async flipped => {
    const jpeg = { blob: new Blob(['first JPEG'], { type: 'image/jpeg' }), width: 1280, height: 720 };
    let finishEncoding!: (image: typeof jpeg) => void, finishSaving!: () => void;
    mocks.capture.mockImplementationOnce((_alternate, _quality, frameCopied) => {
      frameCopied();
      return new Promise(resolve => { finishEncoding = resolve; });
    });
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    const empty = flipped ? shadowedSurface() : emptyFrame();
    const card = printedCard();
    const { tick } = await startAutoPreview(200, empty, flipped);
    await tick();
    await tick(400, empty);
    expect(mocks.capture).not.toHaveBeenCalled();
    await tick(33, card);
    await tick(33, card);
    const fill = container.querySelector<HTMLDivElement>('.auto-countdown > div')!;
    expect(fill.style.animation).toBe('shutter-fill 200ms linear both');
    await tick(100);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.auto-countdown.is-snapped')).not.toBeNull();
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.accept).not.toHaveBeenCalled();
    await tick(33, printedCard(1));
    await tick(250, printedCard(1));
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    await tick(33, empty);
    await tick(33, empty);
    await tick(250, empty);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    await tick(33, card);
    await tick(33, card);
    await tick(200);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    expect(mocks.accept).not.toHaveBeenCalled();
    await act(async () => finishEncoding(jpeg));
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    await tick(33, empty);
    await tick(33, empty);
    await tick(33, card);
    await tick(33, card);
    await tick(200);
    expect(mocks.capture).toHaveBeenCalledTimes(3);
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledTimes(3);
    await act(async () => finishSaving());
    expect(mocks.accept.mock.calls.map(([scan]) => scan.ordinal)).toEqual([0, 1, 2]);
    expect(mocks.success).toHaveBeenCalledTimes(3);
    expect(container.querySelector('.scan-count')?.textContent).toBe('3 / 50');
  });
  it.each([false,true])('captures removal, replacement and stacking by default during a slow save, ignoring a saved off setting (flipped %s)', async flipped => {
    let finishSaving!: () => void;
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    const bounds = { left: 10, top: 12, right: 150, bottom: 108 };
    const first = printedCard(0,248,241,bounds), second = printedCard(1,248,241,bounds), third = printedCard(2,248,241,bounds);
    const { tick } = await startAutoPreview(100, first, flipped, { settings: { stackCards: false, sensitivity: 0.999 } });
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).not.toHaveProperty('stackCards');
    await tick();
    await tick(33, first);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Place the next card');
    await tick(250, first);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    await tick(33, emptyFrame());
    await tick(33, emptyFrame());
    await tick(200, emptyFrame());
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    await tick(33, second);
    await tick(33, second);
    expect(container.querySelector<HTMLDivElement>('.auto-countdown > div')?.style.animation).toBe('shutter-fill 100ms linear both');
    await tick(100);
    await tick(33, third);
    await tick(33, third);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(3);
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    await act(async () => finishSaving());
    expect(mocks.accept.mock.calls.map(([scan]) => scan.ordinal)).toEqual([0, 1, 2]);
  });
  it.each([
    { background: 0, flipped: false }, { background: 248, flipped: false },
    { background: 0, flipped: true }, { background: 248, flipped: true },
  ])('scans identical and different cards through stacking or short removal on background $background (flipped $flipped)', async ({ background, flipped }) => {
    let finishSaving!: () => void;
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    const empty = emptyFrame(background), first = printedCard(0, background, background);
    const { tick } = await startAutoPreview(100, empty, flipped, { settings: { sensitivity: 1 }, videoFrames: true });
    await tick(0, empty); await tick(33, empty);
    await tick(200, empty);
    expect(mocks.capture).not.toHaveBeenCalled();
    const settle = async (card: Uint8Array) => {
      await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
    };
    await settle(first);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    await tick(300, first);
    expect(mocks.capture).toHaveBeenCalledTimes(1);

    // Identical cards are recognized from the placement, never by artwork IDs.
    await tick(33, coveredCard(first)); await tick(33, coveredCard(first)); await settle(first);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    await tick(33, empty);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    await tick(33, empty);
    await settle(first);
    expect(mocks.capture).toHaveBeenCalledTimes(3);

    const next = printedCard(1, background, background);
    await settle(next);
    expect(mocks.capture).toHaveBeenCalledTimes(4);
    for (let i = 0; i < 8; i++) await tick(33, flickeringFrame(next, i / 2));
    expect(mocks.capture).toHaveBeenCalledTimes(4);
    await tick(33, empty); await tick(33, empty); await tick(200, empty);
    expect(mocks.capture).toHaveBeenCalledTimes(4);
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.taken-count')?.textContent).toBe('4 taken');
    await act(async () => finishSaving());
    expect(mocks.accept.mock.calls.map(([scan]) => scan.ordinal)).toEqual([0, 1, 2, 3]);
  });
  it.each([
    { background: 248, flipped: false }, { background: 8, flipped: false },
    { background: 248, flipped: true }, { background: 8, flipped: true },
  ])('captures illustrated identical cards stacked without exposing an empty surface ($background, flipped $flipped)', async ({ background, flipped }) => {
    let finishSaving!: () => void;
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    const card = illustratedCard(background);
    const { tick } = await startAutoPreview(100, emptyFrame(background), flipped, { settings: { sensitivity: 0.9995 }, videoFrames: true });
    await tick(0, emptyFrame(background)); await tick(33, emptyFrame(background));
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    for (let copy = 0; copy < 3; copy++) {
      await tick(33, illustratedCard(background, 12, -20, true));
      if (copy !== 1) await tick(33, illustratedCard(background, 6, -10, true));
      await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
      expect(mocks.capture).toHaveBeenCalledTimes(copy + 2);
    }
    for (let i = 0; i < 8; i++) await tick(33, card);
    expect(mocks.capture).toHaveBeenCalledTimes(4);
    expect(container.querySelector('.taken-count')?.textContent).toBe('4 taken');
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 50');
    await act(async () => finishSaving());
    expect(mocks.accept.mock.calls.map(([scan]) => scan.ordinal)).toEqual([0, 1, 2, 3]);
  });
  it.each([0, 248])('captures a first low-contrast card against background %i after the original empty scene settles', async background => {
    const empty = emptyFrame(background), card = lowContrastCard(background);
    const { tick } = await startAutoPreview(100, empty);
    await tick(0, empty); await tick(33, empty); await tick(200, empty);
    expect(mocks.capture).not.toHaveBeenCalled();
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
    await tick(300, card);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it.each([8, 248])('does not repeatedly scan a noisy stationary card at ignore 95 on background %i', async background => {
    const card = printedCard(0, background, background), first = sensorNoise(card, 1);
    const { tick } = await startAutoPreview(100, first, false, { settings: { sensitivity: 0.9995 }, videoFrames: true });
    await tick(); await tick(33, first); await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
    for (let frame = 2; frame < 50; frame++) {
      await tick(33, sensorNoise(shiftedFrame(card, frame % 3 - 1), frame, frame % 2 ? 8 : 16));
    }
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(200, card);
    expect(mocks.capture).toHaveBeenCalledOnce();
    await tick(33, coveredCard(card)); await tick(33, coveredCard(card));
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
  it.each([
    { background: 8, flipped: false }, { background: 248, flipped: false },
    { background: 8, flipped: true }, { background: 248, flipped: true },
  ])('keeps an already-scanned card blocked through exposure, focus loss and a transient changed frame ($background, flipped $flipped)', async ({ background, flipped }) => {
    const card = printedCard(0, background, background), dim = card.map(value => Math.round(value * 0.05));
    let blurred = card;
    for (let i = 0; i < 8; i++) blurred = softenedFrame(blurred);
    const { tick } = await startAutoPreview(10, card, flipped, { settings: { sensitivity: 0.9995 }, videoFrames: true });
    await tick(); await tick(33, card); await tick(10);
    expect(mocks.capture).toHaveBeenCalledOnce();
    for (const disturbance of [dim, blurred]) {
      await tick(33, disturbance); await tick(33, disturbance); await tick(33, disturbance);
      await tick(33, card); await tick(33, card); await tick(33, card); await tick(100, card);
      expect(mocks.capture).toHaveBeenCalledOnce();
    }
    await tick(33, printedCard(2, background, background));
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(100, card);
    expect(mocks.capture).toHaveBeenCalledOnce();
    await tick(33, coveredCard(card)); await tick(33, coveredCard(card));
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(10);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
  it.each([8, 248])('does not photograph camera noise on the empty background at ignore 95 (%i)', async background => {
    const empty = emptyFrame(background);
    const { tick } = await startAutoPreview(100, empty, false, { settings: { sensitivity: 0.9995 }, videoFrames: true });
    await tick(0, empty); await tick(33, empty);
    for (let frame = 1; frame <= 60; frame++) await tick(33, sensorNoise(empty, frame, frame % 2 ? 8 : 16));
    await tick(33, empty); await tick(33, empty); await tick(200, empty);
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(container.querySelector('.taken-count')?.textContent).toBe('0 taken');
    const card = printedCard(0, background, background);
    await tick(33, card); await tick(33, card); await tick(33, card); await tick(100);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it('continues manual capture beyond eight queued photos and shows taken separately from saved', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let saveFirst!: () => void, saveSecond!: () => void;
    mocks.accept
      .mockImplementationOnce(() => new Promise<void>(resolve => { saveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { saveSecond = resolve; }));
    await renderApp();
    await click('Manual');
    await click('Take photo');
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(container.querySelector('.scanner-alert')).toBeNull();
    for (let i = 0; i < 23; i++) await click('Take photo');
    expect(mocks.capture).toHaveBeenCalledTimes(24);
    expect(mocks.queueFull).not.toHaveBeenCalled();
    expect(container.querySelector('.scanner-alert')).toBeNull();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('24 photos taken');
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 50');
    expect(container.querySelector('.scan-count-spinner')).not.toBeNull();
    expect(container.querySelector('.scan-count')?.getAttribute('aria-label')).toContain('24 processing');
    expect(button('Take photo').disabled).toBe(false);
    expect(container.querySelector('.taken-count')!.compareDocumentPosition(container.querySelector('.scan-count')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(2000));
    await act(async () => saveFirst());
    expect(button('Take photo').disabled).toBe(false);
    await click('Take photo');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('25 photos taken');
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 50');
    await act(async () => saveSecond());
    expect(container.querySelector('.scan-count')?.textContent).toBe('25 / 50');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('25 photos taken');
    expect(container.querySelector('.scan-count-spinner')).toBeNull();
  });
  it('keeps Auto capturing while a long save queue accumulates',async()=>{
    let finishSaving!:()=>void;
    mocks.accept.mockImplementationOnce(()=>new Promise<void>(resolve=>{finishSaving=resolve;}));
    const bounds={left:10,top:12,right:150,bottom:108};
    const card=(index:number)=>printedCard(index,248,241,bounds);
    const {tick}=await startAutoPreview(10,card(0));
    await tick(); await tick(33,card(0)); await tick(10);
    for(let index=1;index<20;index++){
      await tick(33,card(index)); await tick(33,card(index)); await tick(10);
    }
    expect(mocks.capture).toHaveBeenCalledTimes(20);
    expect(mocks.success).toHaveBeenCalledTimes(20);
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('20 photos taken');
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 50');
    expect(container.querySelector('.scan-count')?.getAttribute('aria-label')).toContain('20 processing');
    expect(container.textContent).not.toContain('Queue full');
    await click('Pause scanning'); await act(async()=>finishSaving());
    expect(container.querySelector('.scan-count')?.textContent).toBe('20 / 50');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('20 photos taken');
  });
  it('sounds batch completion when the final Auto frame is copied with earlier photos still saving', async () => {
    let finishSaving!: () => void, finishEncoding!: () => void;
    const jpeg = { blob: new Blob(['captured JPEG']), width: 1280, height: 720 };
    mocks.accept.mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    mocks.capture
      .mockImplementationOnce(async (_alternate, _quality, copied) => { copied(); return jpeg; })
      .mockImplementationOnce(async (_alternate, _quality, copied) => { copied(); return jpeg; })
      .mockImplementationOnce((_alternate, _quality, copied) => {
        copied();
        return new Promise(resolve => { finishEncoding = () => resolve(jpeg); });
      });
    const first = printedCard(), second = printedCard(1, 0, 7), third = printedCard(2), fourth = printedCard(3);
    const { tick } = await startAutoPreview(100, first, false, { settings: { batchTarget: 3 } });
    await tick();
    await tick(33, first);
    await tick(100);
    expect(mocks.complete).not.toHaveBeenCalled();
    await tick(33, second);
    await tick(33, second);
    await tick(100);
    expect(mocks.complete).not.toHaveBeenCalled();
    await tick(33, third);
    await tick(33, third);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(3);
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(container.querySelector('.scanner-alert strong')?.textContent).toBe('Batch Full');
    expect(mocks.success).toHaveBeenCalledTimes(2);
    expect(mocks.accept).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 3');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('3 photos taken');
    expect(container.querySelector('.session-state')?.textContent).toBe('Batch captured · saving photos');
    expect(container.querySelector('.scan-count-spinner')).not.toBeNull();
    await tick(33, fourth);
    await tick(33, fourth);
    await tick(100);
    expect(mocks.capture).toHaveBeenCalledTimes(3);
    await act(async () => finishSaving());
    expect(container.querySelector('.scan-count')?.textContent).toBe('2 / 3');
    await act(async () => finishEncoding());
    expect(container.querySelector('.scan-count')?.textContent).toBe('3 / 3');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('3 photos taken');
    expect(container.querySelector('.scan-count-spinner')).toBeNull();
    expect(container.querySelector('.session-state')?.textContent).toBe('Batch complete');
    expect(mocks.complete).toHaveBeenCalledOnce();
  });
  it('reopens the final slot after an encoding failure and announces the replacement capture', async () => {
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, batchTarget: 1 }));
    mocks.capture.mockImplementationOnce(async (_alternate, _quality, copied) => {
      copied();
      throw new Error('JPEG encoding failed');
    });
    await renderApp();
    await click('Manual');
    await click('Take photo');
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalled();
    expect(container.querySelector('.scanner-alert strong')?.textContent).toBe('Scanner Error');
    expect(container.querySelector('.scanner-alert p')?.textContent).toContain('JPEG encoding failed');
    expect(button('Take photo').disabled).toBe(false);
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('1 photo taken');
    await click('Take photo');
    expect(mocks.complete).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe('2 photos taken');
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 1');
  });
  it('does not replay the batch sound when a retained photo saves on retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, batchTarget: 1 }));
    mocks.accept.mockRejectedValueOnce(new Error('Temporary write failure'));
    await renderApp();
    await click('Manual');
    await click('Take photo');
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 1');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 1');
    expect(mocks.complete).toHaveBeenCalledOnce();
  });
  it.each([false, true])('deletes photos from an active Manual batch through the gallery (menu and bulk %s)', async menu => {
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:manual-photo');
      static revokeObjectURL = vi.fn();
    });
    vi.stubGlobal('Image', class { decode = vi.fn().mockResolvedValue(undefined); });
    await renderApp();
    await click('Manual');
    await click('Take photo');
    await click('Take photo');
    expect(container.querySelector('.session-state')?.textContent).toBe('Manual · tap to take a photo');
    if (menu) {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
      await act(async () => container.querySelector<HTMLButtonElement>('nav button:has(svg.lucide-images)')!.click());
      await act(async () => container.querySelector('.scan-tile')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
      await click('Select all');
      expect(button('Delete selected').disabled).toBe(false);
      await click('Delete selected');
      await click('Delete 2 photos');
    } else {
      await click('2 / 50');
      await act(async () => container.querySelector<HTMLButtonElement>('.scan-tile')!.click());
      expect(button('Delete').disabled).toBe(false);
      await click('Delete');
      await click('Delete image');
    }
    expect(mocks.deleteScans).toHaveBeenCalledOnce();
    expect(mocks.deleteScans.mock.calls[0][0]).toHaveLength(menu ? 2 : 1);
    expect(container.querySelector('.scan-count')?.textContent).toBe(menu ? '0 / 50' : '1 / 50');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe(menu ? '0 photos taken' : '1 photo taken');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog[open] [aria-label="Close dialog"]')!.click());
    await click('Take photo');
    expect(mocks.capture).toHaveBeenCalledTimes(3);
    expect(container.querySelector('.scan-count')?.textContent).toBe(menu ? '1 / 50' : '2 / 50');
    expect(container.querySelector('.taken-count')?.getAttribute('aria-label')).toBe(menu ? '1 photo taken' : '2 photos taken');
  });
  it('shows newest photos first in the gallery and viewer while exporting in capture order', async () => {
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, galleryNewestFirst: true }));
    let urlNumber = 0;
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => `blob:scan-${++urlNumber}`);
      static revokeObjectURL = vi.fn();
    });
    const decode = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('Image', class { decode = decode; });
    await renderApp();
    await click('Manual');
    for (let i = 0; i < 5; i++) await click('Take photo');
    const names = mocks.accept.mock.calls.map(([scan]) => photoTimestamp(scan.capturedAt));
    expect(mocks.capture).toHaveBeenCalledTimes(5);
    expect(mocks.accept).toHaveBeenCalledTimes(5);
    const original = await mocks.capture.mock.results[0].value;
    expect(mocks.accept.mock.calls[0][0].blob).toBe(original.blob);
    expect(mocks.accept.mock.calls[0][0]).toMatchObject({ width: 1280, height: 720 });
    expect(mocks.success).toHaveBeenCalledTimes(5);
    await click('5 / 50');
    const gallery = container.querySelector('dialog[open]');
    expect(gallery?.querySelector('h2')?.textContent).toBe('Gallery');
    expect(gallery?.querySelectorAll('img')).toHaveLength(5);
    expect([...gallery!.querySelectorAll('.scan-name')].map(element => element.textContent)).toEqual([...names].reverse());
    await act(async () => gallery?.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')?.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Settings');
    expect(container.textContent).not.toContain('Newest first');
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).not.toHaveProperty('galleryNewestFirst');
    await click('Done');
    await click('5 / 50');
    expect(container.querySelector('.scan-name')?.textContent).toBe(names[4]);
    await act(async () => container.querySelector<HTMLButtonElement>('.scan-tile')!.click());
    expect(container.querySelector('dialog[open] img[alt="Full-resolution scanned card"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Next card"]')!.click());
    const viewer = () => container.querySelector<HTMLDivElement>('.review-image')!;
    const title = () => viewer().closest('dialog')?.querySelector('h2')?.textContent;
    expect(title()).toBe(names[3]);

    const touch = (type: string, id: number, x: number, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: 'touch' } });
      viewer().dispatchEvent(event);
    };
    const swipe = (from: number, to: number) => act(async () => {
      touch('pointerdown', 1, from, 160);
      touch('pointermove', 1, to, 160);
      touch('pointerup', 1, to, 160);
    });
    const frame = viewer();
    const dialog = frame.closest('dialog');
    const image = frame.querySelector('img')!;
    const currentUrl = image.src;
    let finishDecode!: () => void;
    decode.mockImplementationOnce(() => new Promise(resolve => { finishDecode = resolve; }));
    await swipe(220, 120);
    expect(title()).toBe(names[3]);
    expect(image.src).toBe(currentUrl);
    expect(dialog?.open).toBe(true);
    await act(async () => finishDecode());
    expect(title()).toBe(names[2]);
    expect(viewer()).toBe(frame);
    expect(viewer().closest('dialog')).toBe(dialog);
    expect(viewer().querySelector('img')).toBe(image);
    expect(image.src).not.toBe(currentUrl);
    await swipe(120, 220);
    expect(title()).toBe(names[3]);

    vi.spyOn(viewer(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 300));
    Object.defineProperties(image, { offsetWidth: { value: 240 }, offsetHeight: { value: 260 } });
    await act(async () => {
      touch('pointerdown', 1, 100, 150);
      touch('pointerdown', 2, 175, 150);
      touch('pointermove', 2, 250, 150);
      touch('pointerup', 1, 100, 150);
      touch('pointerup', 2, 250, 150);
    });
    const zoomed = image.style.transform;
    expect(zoomed).toContain('scale(2)');
    await swipe(220, 120);
    expect(title()).toBe(names[3]);
    expect(image.style.transform).toContain('scale(2)');
    expect(image.style.transform).not.toBe(zoomed);

    await act(async () => {
      touch('pointerdown', 1, 100, 150);
      touch('pointerdown', 2, 250, 150);
      touch('pointermove', 2, 175, 150);
      touch('pointerup', 1, 100, 150);
      touch('pointerup', 2, 175, 150);
    });
    expect(image.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(title()).toBe(names[3]);
    await swipe(220, 120);
    expect(title()).toBe(names[2]);

    for (const selector of ['dialog:has(.review-image)', 'dialog:has(.gallery-grid)']) {
      await act(async () => container.querySelector<HTMLButtonElement>(`${selector} [aria-label="Close dialog"]`)!.click());
    }
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Flip Interface"]')!.click());
    await click('5 / 50');
    await act(async () => container.querySelector<HTMLButtonElement>('.scan-tile')!.click());
    expect(title()).toBe(names[4]);
    await swipe(120, 220);
    expect(title()).toBe(names[3]);
    expect(viewer().querySelector('img')?.style.transform).toBe('translate(0px, 0px) scale(1)');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog:has(.review-image) [aria-label="Close dialog"]')!.click());
    const build = vi.spyOn(exportTools, 'createZip').mockResolvedValueOnce(new Blob(['ZIP'], { type: 'application/zip' }));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Export ZIP, 5 saved photos"]')!.click());
    expect(build).toHaveBeenCalledOnce();
    expect(build.mock.calls[0][0].map(scan => scan.id)).toEqual(mocks.accept.mock.calls.map(([scan]) => scan.id));
  });
  it('selects photos with a hold and can retry a failed bulk delete', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:gallery-scan');
      static revokeObjectURL = vi.fn();
    });
    const batch = { id: 'bulk-delete', number: 1, name: 'Batch#001', target: 3, createdAt: 1, status: 'complete', nextOrdinal: 3 };
    const scans = Array.from({ length: 3 }, (_, ordinal) => ({
      id: `photo-${ordinal}`, batchId: batch.id, ordinal, capturedAt: new Date(2026, 10, 24, 13, 4, 5, ordinal).getTime(), blob: new Blob([`photo-${ordinal}`]),
    }));
    mocks.load.mockResolvedValueOnce({ ...loaded, batch, scans });
    await renderApp();
    await click('3 / 3');
    const tiles = [...container.querySelectorAll<HTMLButtonElement>('.scan-tile')];
    expect([...container.querySelectorAll('button')].some(tile => tile.textContent === 'Select')).toBe(false);
    const touch = (type: string, clientY = 100) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 100, clientY });
      Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, isPrimary: { value: true } });
      tiles[0].dispatchEvent(event);
    };
    await act(async () => {
      touch('pointerdown');
      touch('pointermove', 130);
      await vi.advanceTimersByTimeAsync(500);
      touch('pointercancel', 130);
    });
    expect(container.querySelector('.gallery-selection-footer')).toBeNull();
    await act(async () => {
      touch('pointerdown');
      await vi.advanceTimersByTimeAsync(500);
      touch('pointerup');
      tiles[0].click();
    });
    expect(tiles[0].getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.gallery-selection-footer [role="status"]')?.textContent).toBe('1 selected');
    await click('Select all');
    expect(tiles.every(tile => tile.getAttribute('aria-pressed') === 'true')).toBe(true);
    await act(async () => tiles[1].click());
    expect(container.querySelector('.gallery-selection-footer [role="status"]')?.textContent).toBe('2 selected');
    expect(container.querySelector('.review-image')).toBeNull();
    await click('Delete selected');
    await click('Keep photos');
    expect(mocks.deleteScans).not.toHaveBeenCalled();
    expect(tiles[0].getAttribute('aria-pressed')).toBe('true');
    expect(tiles[1].getAttribute('aria-pressed')).toBe('false');
    await click('Delete selected');
    mocks.deleteScans.mockRejectedValueOnce(new Error('Storage temporarily unavailable.'));
    await click('Delete 2 photos');
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toBe('Storage temporarily unavailable.');
    expect(container.querySelectorAll('.scan-tile')).toHaveLength(3);
    expect(container.querySelector('.taken-count')?.textContent).toBe('3 taken');
    await click('Delete 2 photos');
    expect(mocks.deleteScans).toHaveBeenLastCalledWith(['photo-0', 'photo-2']);
    expect(container.querySelectorAll('.scan-tile')).toHaveLength(1);
    expect(container.querySelector('.scan-name')?.textContent).toBe(photoTimestamp(scans[1].capturedAt));
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 3');
    expect(container.querySelector('.taken-count')?.textContent).toBe('1 taken');
    expect(mocks.saveBatch).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'paused', nextOrdinal: 3 }));
    expect(container.textContent).toContain('Scanning paused');
  });
  it('adjusts movement tolerance one point at a time, respects both endpoints, and restores the saved value', async () => {
    await renderApp();
    const openSettings = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
      await click('Settings');
      await act(async () => container.querySelector<HTMLElement>('.advanced-settings summary')!.click());
    };
    await openSettings();
    const slider = () => container.querySelector<HTMLInputElement>('[aria-label="Ignore small movements"]')!;
    const less = () => container.querySelector<HTMLButtonElement>('[aria-label="Ignore less movement"]')!;
    const more = () => container.querySelector<HTMLButtonElement>('[aria-label="Ignore more movement"]')!;
    expect([slider().min, slider().max, slider().step, slider().value]).toEqual(['0', '100', '1', '0']);
    await input('[aria-label="Ignore small movements"]', '38');
    await act(async () => less().click());
    expect(slider().value).toBe('37');
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!).sensitivity).toBe(0.9937);
    await act(async () => more().click());
    expect(slider().value).toBe('38');
    await input('[aria-label="Ignore small movements"]', '0');
    expect(less().disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!).sensitivity).toBe(0.99);
    await act(async () => more().click());
    expect(slider().value).toBe('1');
    await input('[aria-label="Ignore small movements"]', '100');
    expect(more().disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!).sensitivity).toBe(1);
    await act(async () => less().click());
    expect(slider().getAttribute('aria-valuetext')).toBe('99 out of 100');
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderApp();
    await openSettings();
    expect(slider().value).toBe('99');
    expect(mocks.settings).toHaveBeenLastCalledWith(expect.objectContaining({ sensitivity: 0.9999 }));
  });
  it('restores cached camera controls and resets settings without deleting the saved batch', async () => {
    mocks.capabilities={torch:true,exposureMode:['manual','continuous'],focusMode:['manual','continuous']};
    localStorage.setItem('cardslinger-settings',JSON.stringify({...defaults,cameraId:'rear-wide',resolution:3840,zoom:2,torch:true,focusLocked:true,focusDistance:2,lockCamera:true,debug:true,quality:0.86}));
    const b={id:'saved-batch',number:3,name:'Keep these photos',target:5,createdAt:1,status:'paused',nextOrdinal:1};
    mocks.load.mockResolvedValueOnce({...loaded,batch:b,scans:[{id:'saved',batchId:b.id,ordinal:0,blob:new Blob(),thumbnail:new Blob(),processingMs:1,corners:[],width:900,height:1257}]});
    await renderApp();expect(mocks.start).toHaveBeenCalledWith(3840,'rear-wide');
    expect(mocks.control).toHaveBeenCalledWith({torch:true});expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.lock).not.toHaveBeenCalled();
    const flashlight = container.querySelector<HTMLButtonElement>('.scanner-toolbar button[aria-label="Flashlight"]')!;
    expect(flashlight.getAttribute('aria-pressed')).toBe('true');
    await act(async () => flashlight.click());
    expect(mocks.control).toHaveBeenLastCalledWith({ torch: false });
    expect(flashlight.getAttribute('aria-pressed')).toBe('false');
    await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    expect(container.querySelector('nav')?.textContent).not.toContain('Scan details');
    await click('Settings');
    expect(container.querySelector('.advanced-settings')?.textContent).not.toMatch(/Troubleshooting|Lock brightness and color|Flashlight/);
    const quality = container.querySelector<HTMLSelectElement>('select[aria-label="Photo quality"]')!;
    expect(Array.from(quality.options, option => option.text)).toEqual(['Lowest', 'Balanced', 'Best']);
    expect(quality.value).toBe('0.9');
    await act(async () => { quality.value = '0.8'; quality.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mocks.settings.mock.calls.at(-1)?.[0].quality).toBe(0.8);
    await click('Reset settings');
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).toEqual(defaults);
    expect(mocks.settings.mock.calls.at(-1)?.[0]).toEqual(defaults);expect(mocks.start).toHaveBeenLastCalledWith(2560,undefined);
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 5');
    expect(container.querySelector('.batch-name-trigger')?.textContent).toContain('Keep these photos');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('remembers the batch size, photo delay, camera preferences, theme and interface flip after reopening', async () => {
    mocks.capabilities = { torch: true };
    await renderApp();
    const openMenu = () => act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    const flipButton = () => container.querySelector<HTMLButtonElement>('.scanner-toolbar [aria-label="Flip Interface"]')!;
    expect(flipButton().previousElementSibling?.getAttribute('aria-label')).toBe('Flashlight');
    expect(flipButton().getAttribute('aria-pressed')).toBe('false');
    await act(async () => flipButton().click());
    expect(container.querySelector('.interface-flipped main')).not.toBeNull();
    expect(container.querySelector('video')?.style.transform).toBe('scale(1) rotate(180deg)');
    await openMenu();
    await click('Batch Settings0 / 50 cards scanned');
    expect(container.querySelector('dialog h2')?.textContent).toBe('Batch Settings');
    await input('#batch-quantity', '73');
    await click('Save size');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog [aria-label="Close dialog"]')!.click());
    await openMenu();
    await click('Settings');
    const toggle = (name: string) => [...container.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))!.querySelector('input')!;
    await act(async () => toggle('Dark mode').click());
    expect(container.querySelector('.interface-flipped dialog[open]')).not.toBeNull();
    expect(container.querySelector('dialog')?.textContent).not.toContain('Flip Interface');
    await act(async () => toggle('Alternate manual photo method').click());
    const waitSlider = '[aria-label="Wait before each photo"]';
    await input(waitSlider, '4');
    expect(container.querySelector(waitSlider)?.getAttribute('aria-valuetext')).toBe('400 ms');
    expect(mocks.settings).toHaveBeenLastCalledWith(expect.objectContaining({ batchTarget: 73, useImageCapture: true, stabilityMs: 400, flipInterface: true }));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderApp();
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 73');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(container.querySelector('.interface-flipped main')).not.toBeNull();
    await openMenu();
    await click('Settings');
    expect(container.querySelector(waitSlider)?.getAttribute('aria-valuetext')).toBe('400 ms');
    expect(toggle('Dark mode').checked).toBe(true);
    expect(flipButton().getAttribute('aria-pressed')).toBe('true');
    expect(toggle('Alternate manual photo method').checked).toBe(true);
    await click('Done');
    await act(async () => flipButton().click());
    expect(container.querySelector('.interface-flipped')).toBeNull();
    expect(container.querySelector('video')?.style.transform).toBe('scale(1)');
  });
  it('manual mode captures only on tap and keeps working after a camera encoding error', async () => {
    await renderApp(); await click('Manual'); expect(mocks.capture).not.toHaveBeenCalled();
    mocks.capture.mockRejectedValueOnce(new Error('Camera encoding failed')); await click('Take photo');
    expect(mocks.capture).toHaveBeenCalledTimes(1); expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(button('Take photo').disabled).toBe(false); expect(container.textContent).not.toContain('Scanning paused');
    expect(mocks.error).toHaveBeenCalled(); await click('Take photo');
    expect(mocks.accept).toHaveBeenCalledTimes(1); expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 50');
    expect(mocks.create).toHaveBeenCalledTimes(1); expect(mocks.stop).not.toHaveBeenCalled();
  });
  it('uses the flipped orientation for an alternate manual photo', async () => {
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, flipInterface: true, useImageCapture: true }));
    await renderApp(); await click('Manual'); await click('Take photo');
    expect(mocks.capture).toHaveBeenCalledWith(true, 1, expect.any(Function), true, {brightness:100,contrast:100,saturation:100,gamma:1});
    expect(mocks.accept).toHaveBeenCalledOnce();
  });
  it('validates typed zoom-out amounts, keeps the slider synchronized and restores an exact percentage', async () => {
    const number = '[aria-label="Zoom out amount percentage"]', slider = '[aria-label="Zoom out amount"]';
    const field = () => container.querySelector<HTMLInputElement>(number)!;
    const range = () => container.querySelector<HTMLInputElement>(slider)!;
    const openSettings = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
      await click('Settings');
      await act(async () => container.querySelector<HTMLElement>('.auto-zoom-settings summary')!.click());
    };
    await renderApp(); await openSettings();
    for(const invalid of ['', '0', '101', '17.5']) {
      await input(number,invalid);
      expect(field().getAttribute('aria-invalid')).toBe('true');
      expect(range().value).toBe('20');
      expect(JSON.parse(localStorage.getItem('cardslinger-settings')!).autoZoomOutPercent).toBe(20);
    }
    await act(async () => { field().focus(); field().blur(); });
    expect(field().value).toBe('20');
    expect(field().getAttribute('aria-invalid')).toBe('false');
    for(const value of ['1','100','17']) {
      await input(number,value);
      expect(range().value).toBe(value);
      expect(field().getAttribute('aria-invalid')).toBe('false');
    }
    await input(slider,'35'); expect(field().value).toBe('35');
    await input(number,'19');
    await input(number,'101');
    await click('Done'); await openSettings();
    expect(field().value).toBe('19'); expect(range().value).toBe('19');
    await act(async () => root.unmount()); root=createRoot(container);
    await renderApp(); await openSettings();
    expect(field().value).toBe('19'); expect(range().value).toBe('19');
  });
  it('zooms out at the selected photo interval while saves are still queued', async () => {
    localStorage.setItem('cardslinger-settings', JSON.stringify({ ...defaults, zoom: 2 }));
    await renderApp();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Settings');
    await act(async () => container.querySelector<HTMLInputElement>('.auto-zoom input[type="checkbox"]')!.click());
    await act(async () => container.querySelector<HTMLElement>('.auto-zoom-settings summary')!.click());
    await input('.auto-zoom-settings input[type="number"]', '2');
    await input('[aria-label="Zoom out amount"]', '25');
    expect(container.querySelector<HTMLInputElement>('[aria-label="Zoom out amount percentage"]')!.value).toBe('25');
    await input('[aria-label="Zoom out amount percentage"]', '17');
    expect(container.querySelector<HTMLInputElement>('[aria-label="Zoom out amount"]')!.value).toBe('17');
    expect(JSON.parse(localStorage.getItem('cardslinger-settings')!)).toMatchObject({
      autoZoom: true, autoZoomInterval: 2, autoZoomOutPercent: 17,
    });
    await click('Done');
    await click('Manual');

    let finishSaving!: () => void;
    mocks.accept.mockImplementationOnce(() => new Promise<void>(resolve => { finishSaving = resolve; }));
    await click('Take photo');
    expect(mocks.zoom).toHaveBeenLastCalledWith(2);
    await click('Take photo');
    expect(mocks.zoom).toHaveBeenLastCalledWith(1.83);
    expect(mocks.accept).toHaveBeenCalledOnce();
    await click('Take photo');
    expect(mocks.zoom).toHaveBeenLastCalledWith(1.83);
    await click('Take photo');
    expect(mocks.zoom.mock.calls.at(-1)?.[0]).toBeCloseTo(1.6889,6);
    await act(async () => finishSaving());
    expect(container.querySelector('.scan-count')?.textContent).toBe('4 / 50');
  });
  it('follows the batch count after deleting a photo', async () => {
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:gallery-scan');
      static revokeObjectURL = vi.fn();
    });
    localStorage.setItem('cardslinger-settings', JSON.stringify({
      ...defaults, zoom: 2, autoZoom: true, autoZoomInterval: 2, autoZoomOutPercent: 50,
    }));
    await renderApp();
    await click('Manual');
    await click('Take photo');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Pause scanning');
    await click('1 / 50');
    await act(async () => container.querySelector('.scan-tile')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
    await click('Delete selected');
    await click('Delete image');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog[open] [aria-label="Close dialog"]')!.click());

    await click('Take photo');
    expect(mocks.zoom).toHaveBeenLastCalledWith(2);
    await click('Take photo');
    expect(mocks.zoom).toHaveBeenLastCalledWith(1.5);
  });
  it('offers a confirmed batch reset from the Gallery', async () => {
    await renderApp();
    await click('Manual');
    await click('Take photo');
    await act(async () => container.querySelector<HTMLButtonElement>('.scan-count')!.click());
    await click('New batch');
    expect(mocks.clear).not.toHaveBeenCalled();
    await click('Keep batch');
    expect(container.querySelector('.scan-count')?.textContent).toBe('1 / 50');
    await click('New batch');
    await click('Delete & start new');
    expect(mocks.clear).toHaveBeenCalledWith('test-batch');
    expect(container.querySelector('.scan-count')?.textContent).toBe('0 / 50');
  });
  it('switches mode without restarting the camera and persists the selection', async () => {
    await renderApp(); await click('Manual'); await click('Take photo'); await click('Auto');
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true'); expect(button('Pause scanning').disabled).toBe(false);
    expect(mocks.start).toHaveBeenCalledTimes(1); expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.settings.mock.calls.at(-1)?.[0].captureMode).toBe('auto');
  });
  it('keeps a mode selected before saved preferences finish loading', async () => {
    let finish!:(value:typeof loaded)=>void;
    mocks.load.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await renderApp(); await click('Manual'); await act(async()=>finish(loaded));
    expect(button('Manual').getAttribute('aria-pressed')).toBe('true'); expect(button('Take photo').disabled).toBe(false);
  });
  it('edits the visible name before creating a batch, and renames an existing batch', async () => {
    await renderApp();
    await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Edit batch name"]')!.click());
    await input('#batch-name','Binder Friday'); await click('Save name');
    expect(container.querySelector('.batch-name-trigger')?.textContent).toContain('Binder Friday');
    await click('Manual'); await click('Take photo'); expect(mocks.create).toHaveBeenCalledWith(50,'Binder Friday');
    await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Edit batch name"]')!.click());
    await input('#batch-name','Binder Saturday'); await click('Save name');
    expect(mocks.rename).toHaveBeenCalledWith('test-batch','Binder Saturday'); expect(mocks.create).toHaveBeenCalledTimes(1);
    await click('Auto'); await click('Pause scanning');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Batch Settings1 / 50 cards scanned');
    await click('New batch'); await click('Delete & start new');
    expect(mocks.clear).toHaveBeenCalledWith('test-batch');
    expect(container.querySelector('.batch-name-trigger')?.textContent).toBe('Binder Saturday');
    expect(cachedBatchName()).toBe('Binder Saturday');
    await act(async () => root.unmount()); root = createRoot(container);
    mocks.load.mockResolvedValueOnce({ ...loaded, nextBatchNumber: 2 });
    await renderApp(); await click('Manual'); await click('Take photo');
    expect(mocks.create).toHaveBeenLastCalledWith(50, 'Binder Saturday');
  });
  it('resizes a saved batch through the batch dialog and lets capture resume', async () => {
    const batch = { id: 'full', number: 1, name: 'Batch#001', target: 2, createdAt: 1, status: 'complete', nextOrdinal: 2 };
    const scans = [0, 1].map(ordinal => ({ id: `scan-${ordinal}`, batchId: batch.id, ordinal, blob: new Blob(['JPEG']) }));
    mocks.load.mockResolvedValueOnce({ ...loaded, batch, scans });
    await renderApp();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click());
    await click('Batch Settings2 / 2 cards scanned');
    await input('#batch-quantity', '1'); await click('Save size');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('from 2 to');
    expect(mocks.resize).not.toHaveBeenCalled();
    await input('#batch-quantity', '3'); await click('Save size');
    expect(mocks.resize).toHaveBeenCalledWith('full', 3);
    expect(container.querySelector('.scan-count')?.textContent).toBe('2 / 3');
    expect(mocks.settings).toHaveBeenLastCalledWith(expect.objectContaining({ batchTarget: 3 }));
    expect(button('Resume scanning').disabled).toBe(false);
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click());
    await click('Manual'); await click('Take photo');
    expect(mocks.accept).toHaveBeenCalledWith(expect.objectContaining({ batchId: 'full', ordinal: 2 }));
    expect(container.querySelector('.scan-count')?.textContent).toBe('3 / 3');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('recovers storage failures automatically without another snapshot or pausing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','setInterval','clearInterval','Date'] }); mocks.accept.mockRejectedValueOnce(new Error('Quota exceeded'));
    await renderApp(); await click('Manual'); await click('Take photo');
    expect(container.textContent).toContain('Storage unavailable'); expect(container.textContent).not.toContain('Scanning paused');
    expect(mocks.capture).toHaveBeenCalledTimes(1); expect(mocks.accept).toHaveBeenCalledTimes(1);
    await act(async()=>{await vi.advanceTimersByTimeAsync(3001);});
    expect(mocks.accept).toHaveBeenCalledTimes(2); expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(button('Take photo').disabled).toBe(false);
  });
  it('keeps the next sequential default when an empty draft name is saved', async () => {
    cacheBatchName('Remembered name');
    mocks.load.mockResolvedValueOnce({ ...loaded, nextBatchNumber: 8 }); await renderApp();
    await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Edit batch name"]')!.click());
    await input('#batch-name',' '); await click('Save name');
    expect(container.querySelector('.batch-name-trigger')?.textContent).toContain('Batch#008');
    expect(cachedBatchName()).toBeUndefined();
  });
  it('reconnects stalled frames without changing active scan intent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','setInterval','clearInterval','performance'] });
    await renderApp(); await click('Start scanning');
    await act(async()=>{await vi.advanceTimersByTimeAsync(1800);});
    expect(container.textContent).toContain('Camera frames stopped'); expect(container.textContent).not.toContain('Scanning paused');
    await act(async()=>{await vi.advanceTimersByTimeAsync(2001);});
    expect(mocks.start).toHaveBeenCalledTimes(2); expect(button('Pause scanning').disabled).toBe(false);
  });
  it('reconnects a lost camera without pausing an active scan', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','setInterval','clearInterval','Date'] }); await renderApp(); await click('Start scanning');
    await act(async()=>mocks.lost?.('Camera disconnected'));
    expect(container.textContent).not.toContain('Scanning paused'); expect(mocks.error).toHaveBeenCalled();
    await act(async()=>{await vi.advanceTimersByTimeAsync(2001);});
    expect(button('Pause scanning').disabled).toBe(false); expect(mocks.start).toHaveBeenCalledTimes(2);
  });
  it('returns from the background without a Resume tap', async () => {
    let hidden=false; vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);
    await renderApp(); await click('Start scanning');
    await act(async()=>{hidden=true;document.dispatchEvent(new Event('visibilitychange'));});
    await act(async()=>{hidden=false;document.dispatchEvent(new Event('visibilitychange'));});
    expect(button('Pause scanning').disabled).toBe(false); expect(mocks.start).toHaveBeenCalledTimes(2);
  });
  it('releases the camera on window blur even when visible and resumes active scanning on focus', async () => {
    await renderApp(); await click('Start scanning');
    await act(async () => window.dispatchEvent(new Event('blur')));
    expect(document.hidden).toBe(false);
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(button('Enable camera').disabled).toBe(false);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(mocks.start).toHaveBeenCalledTimes(2);
    expect(button('Pause scanning').disabled).toBe(false);
  });
  it('releases the camera on pagehide and waits for pageshow before reconnecting', async () => {
    await renderApp();
    await act(async () => window.dispatchEvent(new Event('pagehide')));
    expect(mocks.stop).toHaveBeenCalledOnce();
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(mocks.start).toHaveBeenCalledOnce();
    await act(async () => window.dispatchEvent(new Event('pageshow')));
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });
});
