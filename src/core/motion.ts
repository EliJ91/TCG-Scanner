import { previewWidth, type CardPresence } from './card-presence';
import { defaults } from './types';

export type MotionState = 'waiting' | 'moving' | 'focusing' | 'stabilizing' | 'ready';
export interface MotionReading {
  score: number; noise: number; stability: number; state: MotionState;
  awaitingNextCard: boolean; cycle: number;
  awaitingPlacement?: boolean;
}

/** Compare local structure, independently of surface color and exposure/gain.
 * Short horizontal strips also cancel rolling-light bands. A correlated blur
 * does not count as placement, and no buffers are allocated while comparing.
 */
function placementChanged(gray: Uint8Array, reference: Uint8Array) {
  const strip = previewWidth / 4, minimum = Math.ceil(gray.length * 0.008);
  let changed = 0, changedRows = 0, lastChangedRow = -1;
  for (let start = 0; start < gray.length; start += strip) {
    let sum = 0, referenceSum = 0, squares = 0, referenceSquares = 0, cross = 0;
    for (let i = start; i < start + strip; i++) {
      const value = gray[i], before = reference[i];
      sum += value; referenceSum += before;
      squares += value * value; referenceSquares += before * before; cross += value * before;
    }
    const variance = Math.max(0, squares - sum * sum / strip);
    const referenceVariance = Math.max(0, referenceSquares - referenceSum * referenceSum / strip);
    if (variance + referenceVariance < strip * 16) continue;
    const correlation = (cross - sum * referenceSum / strip) / Math.sqrt(variance * referenceVariance);
    if (correlation >= 0.9) continue;
    const scale = Math.max(4, Math.sqrt(variance / strip));
    const referenceScale = Math.max(4, Math.sqrt(referenceVariance / strip));
    for (let i = start; i < start + strip; i++) {
      if (Math.abs((gray[i] - sum / strip) / scale - (reference[i] - referenceSum / strip) / referenceScale) <= 0.8) continue;
      changed++;
      const row = Math.floor(i / previewWidth);
      if (row !== lastChangedRow) { changedRows++; lastChangedRow = row; }
    }
    if (changed >= minimum && changedRows >= 3) return true;
  }
  return false;
}

/** One quiet interval per placement, rearmed by removal or a new card on top. */
export class MotionDetector {
  private previous?: Uint8Array;
  private captured?: Uint8Array;
  private hasReference = false;
  private noise = 2;
  private score = 0;
  private state: MotionState = 'waiting';
  private stableStart: number | null = null;
  private lastTime: number | null = null;
  private needsRemoval = false;
  private emptyFrames = 0;
  private movedSinceCapture = false;
  private cycle = 0;
  constructor(public stabilityMs = defaults.stabilityMs, public sensitivity = defaults.sensitivity) {}

  get deadline() { return this.state === 'stabilizing' && this.stableStart !== null ? this.stableStart + this.stabilityMs : null; }
  private get awaitingNextCard() { return this.needsRemoval && !this.movedSinceCapture; }

  reset(requireRemoval = this.needsRemoval) {
    this.previous = undefined;
    this.hasReference = false;
    this.state = 'waiting';
    this.stableStart = this.lastTime = null;
    this.needsRemoval = requireRemoval;
    this.movedSinceCapture = false;
    this.emptyFrames = this.score = 0;
  }

  consume() {
    this.cycle++;
    const { previous, lastTime } = this;
    this.reset(true);
    // Compare the next frame to the one just captured, even during JPEG encoding.
    this.previous = previous;
    this.lastTime = lastTime;
    if (previous) this.remember(previous);
  }

  private remember(gray: Uint8Array) {
    if (this.captured?.length !== gray.length) this.captured = new Uint8Array(gray.length);
    this.captured!.set(gray);
    this.hasReference = true;
  }

  update(gray: Uint8Array, now: number, presence: CardPresence, focused = true): MotionReading {
    if (this.lastTime !== null && now - this.lastTime > 650) this.reset();
    const previous = this.previous;
    this.lastTime = now;
    this.score = 0;
    // The stillness preference must not disable detection of the next physical
    // placement. Compare to the shutter frame too, so slow changes accumulate.
    const placementMoving = !!previous && this.needsRemoval && placementChanged(gray, previous);
    const newPlacement = this.awaitingNextCard && (placementMoving
      || (this.hasReference && placementChanged(gray, this.captured!)));
    if (previous) {
      // Remove a uniform exposure shift before counting changed pixels.
      let shift = 0;
      for (let i = 0; i < gray.length; i++) shift += gray[i] - previous[i];
      shift /= gray.length;
      const threshold = this.sensitivity === 0 ? 0 : Math.max(11, this.noise * 3.5);
      let residual = 0, changed = 0;
      for (let i = 0; i < gray.length; i++) {
        const difference = Math.abs(gray[i] - previous[i] - shift);
        residual += difference;
        if (difference > threshold) changed++;
      }
      this.score = changed / gray.length;
      if (this.score < this.sensitivity * 0.35) this.noise = this.noise * 0.95 + Math.min(residual / gray.length, 5) * 0.05;
      previous.set(gray);
    } else this.previous = gray.slice();

    const moving = (this.sensitivity < 1 && this.score > this.sensitivity) || placementMoving;
    if (this.needsRemoval) {
      if (!this.hasReference) this.remember(gray);
      this.emptyFrames = presence === 'empty' ? this.emptyFrames + 1 : 0;
      if (this.emptyFrames >= 2) this.needsRemoval = false;
      if (newPlacement) this.movedSinceCapture = true;
    }
    if (presence !== 'card' || this.awaitingNextCard || !previous) {
      this.state = 'waiting';
      this.stableStart = null;
    } else if (!focused) {
      this.state = 'focusing';
      this.stableStart = null;
    } else if (moving) {
      this.state = 'moving';
      this.stableStart = null;
    } else if (this.state !== 'ready') {
      this.state = 'stabilizing';
      this.stableStart ??= now;
    }
    return this.advance(now);
  }

  /** A confirmed still frame can reach its deadline between camera frames. */
  advance(now: number): MotionReading {
    if (this.lastTime !== null && now - this.lastTime > 650) this.reset();
    const deadline = this.deadline;
    if (deadline !== null && now >= deadline) this.state = 'ready';
    return { score: this.score, noise: this.noise, state: this.state,
      awaitingNextCard: this.awaitingNextCard, cycle: this.cycle,
      stability: this.stableStart === null ? 0 : Math.min(1, Math.max(0, (now - this.stableStart) / this.stabilityMs)) };
  }
}

/** Reused luma buffer for the entire visible camera image, excluding UI overlays. */
export function toLuma(rgba: Uint8ClampedArray, output: Uint8Array, flipped = false) {
  const step = flipped ? -1 : 1;
  let pixel = flipped ? output.length - 1 : 0;
  for (let i = 0; i < output.length * 4; i += 4, pixel += step) {
    output[pixel] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  }
}
