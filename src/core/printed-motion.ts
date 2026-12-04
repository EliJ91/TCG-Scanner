import { previewHeight, previewWidth } from './card-presence';

const width = previewWidth / 2, height = previewHeight / 2;
const patch = 6, samples = patch * patch, capacity = 24, radius = 12, voteWidth = radius * 2 + 1;

function downsample(gray: Uint8Array, target: Float32Array) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * 2 * previewWidth + x * 2;
      target[y * width + x] = (gray[index] + gray[index + 1] + gray[index + previewWidth] + gray[index + previewWidth + 1]) / 4;
    }
  }
}

/** Match displaced printed patches, rather than requiring changed artwork or
 * a blank gap. Templates are prepared lazily after capture; buffers are reused.
 * Normalized patch correlation rejects brightness/gain changes, and several
 * spatially separated patches must agree on a substantial displacement.
 */
export class PrintedMotionTracker {
  private prepared = false;
  private count = 0;
  private reference = new Float32Array(width * height);
  private current = new Float32Array(width * height);
  private templates = new Float32Array(capacity * samples);
  private xs = new Uint8Array(capacity);
  private ys = new Uint8Array(capacity);
  private dxs = new Int8Array(capacity);
  private dys = new Int8Array(capacity);
  private valid = new Uint8Array(capacity);
  private votes = new Uint8Array(voteWidth * voteWidth);

  reset() { this.prepared = false; this.count = 0; }

  private prepare(gray: Uint8Array) {
    downsample(gray, this.reference);
    this.prepared = true;
    for (let y = 2; y <= height - patch - 2 && this.count < capacity; y += 8) {
      for (let x = 2; x <= width - patch - 2 && this.count < capacity; x += 8) {
        let sum = 0, squares = 0, xx = 0, yy = 0, xy = 0;
        for (let py = 0; py < patch; py++) {
          for (let px = 0; px < patch; px++) {
            const index = (y + py) * width + x + px, value = this.reference[index];
            sum += value; squares += value * value;
            if (px > 0 && px < patch - 1 && py > 0 && py < patch - 1) {
              const gx = this.reference[index + 1] - this.reference[index - 1];
              const gy = this.reference[index + width] - this.reference[index - width];
              xx += gx * gx; yy += gy * gy; xy += gx * gy;
            }
          }
        }
        const variance = squares - sum * sum / samples;
        // Flat backgrounds and straight edges cannot establish reliable 2D motion.
        if (variance < samples * 64 || Math.min(xx, yy) < 256 || xx * yy - xy * xy < xx * yy * 0.12) continue;
        const scale = Math.sqrt(variance / samples), offset = this.count * samples;
        for (let py = 0; py < patch; py++) {
          for (let px = 0; px < patch; px++) {
            this.templates[offset + py * patch + px] = (this.reference[(y + py) * width + x + px] - sum / samples) / scale;
          }
        }
        this.xs[this.count] = x; this.ys[this.count] = y; this.count++;
      }
    }
  }

  private score(feature: number, x: number, y: number) {
    let sum = 0, squares = 0, cross = 0;
    const offset = feature * samples;
    for (let py = 0; py < patch; py++) {
      for (let px = 0; px < patch; px++) {
        const value = this.current[(y + py) * width + x + px];
        sum += value; squares += value * value;
        cross += value * this.templates[offset + py * patch + px];
      }
    }
    const variance = squares - sum * sum / samples;
    return variance < samples * 16 ? 0 : cross / Math.sqrt(samples * variance);
  }

  private targetWasStationary(x: number, y: number) {
    let sum = 0, beforeSum = 0, squares = 0, beforeSquares = 0, cross = 0;
    for (let py = 0; py < patch; py++) {
      for (let px = 0; px < patch; px++) {
        const index = (y + py) * width + x + px, value = this.current[index], before = this.reference[index];
        sum += value; beforeSum += before;
        squares += value * value; beforeSquares += before * before; cross += value * before;
      }
    }
    const variance = squares - sum * sum / samples, beforeVariance = beforeSquares - beforeSum * beforeSum / samples;
    return variance >= samples * 16 && beforeVariance >= samples * 16
      && (cross - sum * beforeSum / samples) / Math.sqrt(variance * beforeVariance) >= 0.9;
  }

  moved(gray: Uint8Array, reference: Uint8Array, sensitivity: number) {
    if (!this.prepared) this.prepare(reference);
    if (this.count < 3) return false;
    downsample(gray, this.current);
    this.votes.fill(0); this.valid.fill(0);
    const tolerance = Math.max(0, Math.min(1, (sensitivity - 0.99) / 0.01));
    const minimumDistance = (3 + 3 * tolerance) / 2;
    let peak = 0;
    for (let feature = 0; feature < this.count; feature++) {
      const x = this.xs[feature], y = this.ys[feature], direct = this.score(feature, x, y);
      if (direct >= 0.9) continue;
      let best = direct, bestX = 0, bestY = 0;
      for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, height - patch - y); dy++) {
        for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, width - patch - x); dx++) {
          const score = this.score(feature, x + dx, y + dy);
          if (score > best) { best = score; bestX = dx; bestY = dy; }
        }
      }
      if (best < 0.94 || best - direct < 0.12 || bestX * bestX + bestY * bestY < minimumDistance * minimumDistance) continue;
      // A repeated glyph already present at the target is not evidence that a
      // patch moved there (for example when glare hides its original copy).
      if (this.targetWasStationary(x + bestX, y + bestY)) continue;
      this.valid[feature] = 1; this.dxs[feature] = bestX; this.dys[feature] = bestY;
      for (let dy = Math.max(-radius, bestY - 1); dy <= Math.min(radius, bestY + 1); dy++) {
        for (let dx = Math.max(-radius, bestX - 1); dx <= Math.min(radius, bestX + 1); dx++) {
          const votes = ++this.votes[(dy + radius) * voteWidth + dx + radius];
          peak = Math.max(peak, votes);
        }
      }
    }
    if (peak < 3) return false;
    for (let bin = 0; bin < this.votes.length; bin++) {
      if (this.votes[bin] < 3) continue;
      const peakX = bin % voteWidth - radius, peakY = Math.floor(bin / voteWidth) - radius;
      let count = 0, minX = width, maxX = 0, minY = height, maxY = 0;
      for (let feature = 0; feature < this.count; feature++) {
        if (!this.valid[feature] || Math.abs(this.dxs[feature] - peakX) > 1 || Math.abs(this.dys[feature] - peakY) > 1) continue;
        count++;
        minX = Math.min(minX, this.xs[feature]); maxX = Math.max(maxX, this.xs[feature]);
        minY = Math.min(minY, this.ys[feature]); maxY = Math.max(maxY, this.ys[feature]);
      }
      if (count >= 3 && maxX - minX >= patch && maxY - minY >= patch) return true;
    }
    return false;
  }
}
