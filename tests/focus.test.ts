import { describe, expect, it } from 'vitest';
import { FocusDetector } from '../src/core/focus';
import { previewWidth } from '../src/core/card-presence';
import { emptyFrame, flickeringFrame, printedCard, softenedFrame } from './card-frame';

describe('autofocus settling', () => {
  it('requires fresh, consistently sharp frames instead of counting a timer check as a frame', () => {
    const focus = new FocusDetector(), card = printedCard();
    expect(focus.update(card, previewWidth, true)).toBe(false);
    expect(focus.update(card, previewWidth, false)).toBe(false);
    expect(focus.update(card, previewWidth, true)).toBe(true);
  });

  it('waits through a sharpness drop and cannot accept consistently blurred frames after it', () => {
    const focus = new FocusDetector(), card = printedCard(), blurred = softenedFrame(card);
    focus.update(card, previewWidth, true);
    expect(focus.update(card, previewWidth, true)).toBe(true);
    expect(focus.update(blurred, previewWidth, false)).toBe(false);
    for (let i = 0; i < 5; i++) expect(focus.update(blurred, previewWidth, true)).toBe(false);
    expect(focus.update(card, previewWidth, true)).toBe(false);
    expect(focus.update(card, previewWidth, true)).toBe(true);
  });

  it('waits while the reported lens position changes even when image sharpness is stable', () => {
    const focus = new FocusDetector(), card = printedCard();
    focus.update(card, previewWidth, true, 1);
    expect(focus.update(card, previewWidth, true, 1)).toBe(true);
    expect(focus.update(card, previewWidth, false, 2)).toBe(false);
    expect(focus.update(card, previewWidth, true, 3)).toBe(false);
    expect(focus.update(card, previewWidth, true, 3)).toBe(true);
  });

  it('keeps focus through automatic exposure changes without retaining a brighter sharpness peak', () => {
    const focus = new FocusDetector(), card = printedCard();
    focus.update(card, previewWidth, true);
    expect(focus.update(card, previewWidth, true)).toBe(true);
    const adjusted = card.map(value => value * 0.7 + 30);
    expect(focus.update(adjusted, previewWidth, true)).toBe(true);
  });

  it('rejects a stable image without sharp detail and starts fresh for a new card', () => {
    const focus = new FocusDetector();
    for (let i = 0; i < 5; i++) expect(focus.update(emptyFrame(), previewWidth, true)).toBe(false);
    focus.reset();
    const next = printedCard(2);
    expect(focus.update(next, previewWidth, true)).toBe(false);
    expect(focus.update(next, previewWidth, true)).toBe(true);
  });

  it.each([false,true])('keeps a clear card focused through changing illumination bands (clipped highlights %s)', bright => {
    const focus = new FocusDetector(), card = printedCard();
    const lighting = (phase: number) => flickeringFrame(card,phase,bright);
    focus.update(lighting(0), previewWidth, true);
    expect(focus.update(lighting(0), previewWidth, true)).toBe(true);
    for (let phase = 0.5; phase < 8; phase += 0.5) expect(focus.update(lighting(phase), previewWidth, true)).toBe(true);
  });

  it('ignores small focus-distance telemetry jitter while the card remains sharp', () => {
    const focus = new FocusDetector(), card = printedCard();
    focus.update(card, previewWidth, true, 1);
    for (const distance of [1.0002,0.9998,1.0001,0.9999,1]) expect(focus.update(card, previewWidth, true, distance)).toBe(true);
  });

  it('does not let one noisy sharpness spike permanently block a clear card', () => {
    const focus = new FocusDetector(), card = printedCard();
    const spike = card.map((value, index) => Math.min(255, value + (index % 3 === 0 ? 8 : -8)));
    expect(focus.update(spike, previewWidth, true)).toBe(false);
    focus.update(card, previewWidth, true);
    focus.update(card, previewWidth, true);
    expect(focus.update(card, previewWidth, true)).toBe(true);
  });

  it('continues blocking a real blur drop instead of capturing after a timeout', () => {
    const focus = new FocusDetector(), card = printedCard(), blurred = softenedFrame(card);
    focus.update(card, previewWidth, true);
    expect(focus.update(card, previewWidth, true)).toBe(true);
    for (let frame = 0; frame < 60; frame++) expect(focus.update(blurred, previewWidth, true)).toBe(false);
  });
});
