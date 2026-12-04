import { previewHeight, previewWidth } from '../src/core/card-presence';

export function emptyFrame(level = 248) {
  return new Uint8Array(previewWidth * previewHeight).fill(level);
}

export function shadowedSurface() {
  const frame = emptyFrame(240);
  for (let y = 26; y < 94; y++) {
    const falloff = Math.min(1, (y - 26) / 5, (94 - y) / 5);
    for (let x = 46; x <= 54; x++) {
      frame[y * previewWidth + x] = Math.round(240 - 75 * (1 - Math.abs(x - 50) / 4) * falloff);
    }
  }
  return frame;
}

export function noisySurface(seed = 1) {
  const frame = emptyFrame(180);
  for (let y = 0; y < previewHeight; y++) {
    for (let x = 0; x < previewWidth; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const amplitude = x > 35 && x < 125 && y > 20 && y < 100 ? 45 : 6;
      frame[y * previewWidth + x] += seed % (amplitude * 2 + 1) - amplitude;
    }
  }
  return frame;
}

export function obstructedFrame() {
  const frame = emptyFrame();
  for (let y = 18; y < 102; y++) frame.fill(120 + Math.round(y / 4), y * previewWidth + 40, y * previewWidth + 120);
  return frame;
}

export function printedCard(seed = 0, background = 248, border = 241, bounds = { left: 50, top: 24, right: 110, bottom: 96 }) {
  const { left, top, right, bottom } = bounds;
  const frame = emptyFrame(background);
  for (let y = Math.max(0, top); y < Math.min(previewHeight, bottom); y++) {
    for (let x = Math.max(0, left); x < Math.min(previewWidth, right); x++) {
      const artwork = x >= left + 3 && x < right - 3 && y >= top + 4 && y < bottom - 4;
      // Different seeds change the printed structure, rather than only shifting
      // the phase of the same pattern (which is indistinguishable from wobble).
      frame[y * previewWidth + x] = artwork ? 25 + (x * (23 + seed * 7) + y * (17 + seed * 11) + seed * 37) % 163 : border;
    }
  }
  return frame;
}

/** A hand/card passing over part of the artwork before an identical card settles. */
export function coveredCard(frame: Uint8Array) {
  const result = frame.slice();
  for (let y = 30; y < 90; y++) result.fill(145, y * previewWidth + 45, y * previewWidth + 115);
  return result;
}

/** Independent, clipped camera noise on an otherwise unchanged scene. */
export function sensorNoise(frame: Uint8Array, seed: number, amplitude = 8) {
  return frame.map(value => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.max(0, Math.min(255, value + seed % (amplitude * 2 + 1) - amplitude));
  });
}

export function shiftedFrame(frame: Uint8Array, dx: number, dy = 0) {
  return frame.map((_, index) => {
    const x = Math.max(0, Math.min(previewWidth - 1, index % previewWidth + dx));
    const y = Math.max(0, Math.min(previewHeight - 1, Math.floor(index / previewWidth) + dy));
    return frame[y * previewWidth + x];
  });
}

export function lowContrastCard(background: number, seed = 0) {
  return printedCard(seed, background, background).map(value => value === background
    ? background : background > 128 ? Math.round(229 + value / 14) : Math.round(value / 8));
}

export function softenedFrame(frame: Uint8Array) {
  const result = frame.slice();
  for (let y = 1; y < previewHeight - 1; y++) {
    for (let x = 1; x < previewWidth - 1; x++) {
      const index = y * previewWidth + x;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) sum += frame[index + dy * previewWidth + dx];
      }
      result[index] = (frame[index] + sum / 9) / 2;
    }
  }
  return result;
}

/** Row-wise gain changes model light flicker/banding without moving the card. */
export function flickeringFrame(frame: Uint8Array, phase: number, bright = false) {
  return frame.map((value, index) => {
    const row = Math.floor(index / previewWidth);
    const gain = (bright ? 1.2 : 0.55) + 0.3 * Math.sin(row * 0.07 + phase);
    return Math.max(0, Math.min(255, value * gain + 20));
  });
}
