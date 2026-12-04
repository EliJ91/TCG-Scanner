import { previewWidth, type CardPresence } from './card-presence';
import { defaults } from './types';

export type MotionState = 'waiting' | 'moving' | 'focusing' | 'stabilizing' | 'ready';
export interface MotionReading {
  score: number; noise: number; stability: number; state: MotionState;
  awaitingNextCard: boolean; cycle: number;
  awaitingPlacement?: boolean;
}

function block(gray: Uint8Array, x: number, y: number) {
  const index = y * previewWidth + x;
  return (gray[index] + gray[index + 1] + gray[index + previewWidth] + gray[index + previewWidth + 1]) / 4;
}

/** Average neighboring pixels before normalizing: otherwise noise on a plain
 * surface is amplified to the same strength as genuine printed structure. */
function placementDifference(gray: Uint8Array, reference: Uint8Array, tolerance: number, dx = 0, dy = 0) {
  const minimum = Math.ceil(gray.length / 4 * (0.008 + tolerance * 0.012));
  const minimumDetail = (4 + tolerance * 4) ** 2;
  const minimumDifference = 3 + tolerance * 5;
  let changed = 0, changedRows = 0, lastChangedRow = -1;
  for (let y = 2; y < gray.length / previewWidth - 3; y += 2) {
    for (let left = 2; left < previewWidth - 3; left += previewWidth / 4) {
      const right = Math.min(left + previewWidth / 4, previewWidth - 2), samples = (right - left) / 2;
      let sum = 0, referenceSum = 0, squares = 0, referenceSquares = 0, cross = 0;
      for (let x = left; x < right; x += 2) {
        const value = block(gray, x, y), before = block(reference, x + dx, y + dy);
        sum += value; referenceSum += before;
        squares += value * value; referenceSquares += before * before; cross += value * before;
      }
      const variance = Math.max(0, squares - sum * sum / samples);
      const referenceVariance = Math.max(0, referenceSquares - referenceSum * referenceSum / samples);
      if (Math.max(variance, referenceVariance) < samples * minimumDetail) continue;
      const correlation = (cross - sum * referenceSum / samples) / Math.sqrt(variance * referenceVariance);
      if (correlation >= 0.9) continue;
      const scale = Math.max(4, Math.sqrt(variance / samples));
      const referenceScale = Math.max(4, Math.sqrt(referenceVariance / samples));
      for (let x = left; x < right; x += 2) {
        const difference = Math.abs((block(gray, x, y) - sum / samples) / scale
          - (block(reference, x + dx, y + dy) - referenceSum / samples) / referenceScale);
        if (difference <= 0.8 || difference * Math.min(scale, referenceScale) <= minimumDifference) continue;
        changed++;
        if (y !== lastChangedRow) { changedRows++; lastChangedRow = y; }
      }
      if (changed >= minimum && changedRows >= 3) return true;
    }
  }
  return false;
}

function placementChanged(gray: Uint8Array, reference: Uint8Array, sensitivity: number) {
  const tolerance = Math.max(0, Math.min(1, (sensitivity - 0.99) / 0.01));
  if (!placementDifference(gray, reference, tolerance)) return false;
  // A small camera/card wobble is not a new placement. Check alignment only
  // after finding a candidate; still frames keep the inexpensive first pass.
  const jitter = tolerance >= 0.9 ? 2 : tolerance >= 0.5 ? 1 : 0;
  for (const dy of smallOffsets) {
    if (Math.abs(dy) > jitter) continue;
    for (const dx of smallOffsets) {
      if (Math.abs(dx) > jitter) continue;
      if ((dx || dy) && !placementDifference(gray, reference, tolerance, dx, dy)) return false;
    }
  }
  return true;
}
const smallOffsets = [0, -1, 1, -2, 2];

/** One quiet interval per placement, rearmed by removal or a new card on top. */
export class MotionDetector {
  private previous?: Uint8Array;
  private previousPresence?: CardPresence;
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
    this.previousPresence = undefined;
    this.hasReference = false;
    this.state = 'waiting';
    this.stableStart = this.lastTime = null;
    this.needsRemoval = requireRemoval;
    this.movedSinceCapture = false;
    this.emptyFrames = this.score = 0;
  }

  consume() {
    this.cycle++;
    const { previous, previousPresence, lastTime } = this;
    this.reset(true);
    // Compare the next frame to the one just captured, even during JPEG encoding.
    this.previous = previous;
    this.previousPresence = previousPresence;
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
    // Keep local placements detectable while respecting the user's tolerance
    // for noise/jitter. The shutter reference also accumulates slow movement.
    const placementMoving = !!previous && this.needsRemoval && placementChanged(gray, previous, this.sensitivity);
    // One transient loss of detail must not release the duplicate guard.
    // Removal is confirmed below by two empty frames; a changed card may also
    // qualify directly against the shutter reference.
    const newPlacement = this.awaitingNextCard && presence !== 'empty'
      && ((placementMoving && this.previousPresence !== 'empty')
        || (this.hasReference && placementChanged(gray, this.captured!, this.sensitivity)));
    this.previousPresence = presence;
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
