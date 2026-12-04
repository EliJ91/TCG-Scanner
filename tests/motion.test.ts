import { describe, it, expect } from 'vitest';
import { CardPresenceDetector } from '../src/core/card-presence';
import { MotionDetector, toLuma } from '../src/core/motion';
import { coveredCard, emptyFrame, flickeringFrame, illustratedCard, lowContrastCard, noisySurface, obstructedFrame, printedCard, sensorNoise, shadowedSurface, shiftedFrame, softenedFrame } from './card-frame';

const presence = new CardPresenceDetector();
function sample(d: MotionDetector, frame: Uint8Array, now: number) {
  return d.update(frame, now, presence.detect(frame));
}

describe('card-gated motion', () => {
  it.each([
    { background: 248, flipped: false }, { background: 8, flipped: false },
    { background: 248, flipped: true }, { background: 8, flipped: true },
  ])('recognizes identical cards sliding onto a stack while printed artwork stays visible ($background, flipped $flipped)', ({ background, flipped }) => {
    const orient = (frame: Uint8Array) => flipped ? frame.slice().reverse() : frame;
    const card = orient(illustratedCard(background));
    const d = new MotionDetector(100, 0.9995);
    expect(presence.detect(card)).toBe('card');
    sample(d, card, 0); sample(d, card, 33); expect(d.advance(133).state).toBe('ready'); d.consume();
    for (let copy = 0; copy < 3; copy++) {
      const now = 166 + copy * 400;
      const path = copy === 1 ? [[12, -20], [0, 0]] : [[12, -20], [6, -10], [0, 0]];
      for (const [index, [dx, dy]] of path.entries()) {
        const sliding = orient(illustratedCard(background, dx, dy, true));
        // Stacking never exposes a bare surface or hides all printed artwork.
        expect(presence.detect(sliding)).toBe('card');
        sample(d, sliding, now + index * 33);
      }
      sample(d, card, now + 99); sample(d, card, now + 132);
      expect(d.advance(now + 232).state).toBe('ready'); d.consume();
      for (const delay of [265, 298, 331]) expect(sample(d, card, now + delay).state).toBe('waiting');
    }
  });

  it.each([8, 248])('keeps a stationary illustrated card locked through camera changes on background %i', background => {
    const d = new MotionDetector(10, 0.9995), card = illustratedCard(background);
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    let blurred = card;
    for (let i = 0; i < 8; i++) blurred = softenedFrame(blurred);
    const frames = [blurred, blurred, blurred, card, card,
      ...Array.from({ length: 20 }, (_, phase) => sensorNoise(flickeringFrame(shiftedFrame(card, phase % 3 - 1), phase / 2), phase, 8)),
      ...Array.from({ length: 20 }, (_, phase) => card.map(value => Math.round(255 * (value / 255) ** (1 + 0.8 * Math.sin(phase / 2))))),
      ...Array.from({ length: 20 }, (_, phase) => card.map((value, index) => Math.min(255,
        value + 100 * (0.5 + 0.5 * Math.sin(phase / 2))
          * Math.exp(-((index % 160 - 80) ** 2 / 400 + (Math.floor(index / 160) - 60) ** 2 / 900))))),
      card, card, card];
    frames.forEach((frame, index) => {
      sample(d, frame, 66 + index * 33);
      expect(d.advance(76 + index * 33).state).not.toBe('ready');
    });
    expect(d.advance(66 + frames.length * 33).awaitingNextCard).toBe(true);
  });
  it('does not release the duplicate guard when exposure temporarily hides printed detail for multiple frames', () => {
    const d = new MotionDetector(10, 0.9995), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    const dim = card.map(value => Math.round(value * 0.05));
    expect(presence.detect(dim)).toBe('empty');
    for (const now of [66, 99, 132]) sample(d, dim, now);
    for (const now of [165, 198, 231, 264, 297]) expect(sample(d, card, now)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(d.advance(310).state).toBe('waiting');
  });

  it('cancels an isolated changed-frame trigger when the already-scanned card returns', () => {
    const d = new MotionDetector(10, 0.9995), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    sample(d, printedCard(2), 66);
    for (const now of [99, 132, 165, 198]) expect(sample(d, card, now)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(d.advance(210).state).toBe('waiting');
  });

  it('does not treat several defocused frames as removal or another physical placement', () => {
    const d = new MotionDetector(10, 0.9995), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    let blurred = card;
    for (let i = 0; i < 8; i++) blurred = softenedFrame(blurred);
    for (const now of [66, 99, 132]) d.update(blurred, now, presence.detect(blurred), false);
    for (const now of [165, 198, 231, 264]) expect(sample(d, card, now)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
  });

  it('revokes a changed-card candidate if the original card returns before the shutter deadline', () => {
    const d = new MotionDetector(100, 0.9995), card = printedCard(), next = printedCard(2);
    sample(d, card, 0); sample(d, card, 33); d.advance(133); d.consume();
    sample(d, next, 166); sample(d, next, 199);
    expect(d.deadline).toBe(299);
    expect(d.update(card, 299, 'card', true, false)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(d.deadline).toBeNull();
    expect(d.advance(350).state).toBe('waiting');
  });

  it.each(['tone', 'glare', 'bands'] as const)('does not repeat a stationary scan through changing %s and subsequent stillness', kind => {
    const d = new MotionDetector(10, 0.9995), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    for (let frame = 0; frame < 120; frame++) {
      const adjusted = kind === 'tone'
        ? card.map(value => Math.round(255 * (value / 255) ** (1 + 0.8 * Math.sin(frame * 0.15))))
        : kind === 'bands' ? sensorNoise(flickeringFrame(card, frame * 0.2), frame, 8)
        : card.map((value, index) => Math.min(255, value + 100 * (0.5 + 0.5 * Math.sin(frame * 0.15))
          * Math.exp(-((index % 160 - 80) ** 2 / 400 + (Math.floor(index / 160) - 60) ** 2 / 900))));
      sample(d, adjusted, 66 + frame * 33);
      expect(d.advance(76 + frame * 33).state).not.toBe('ready');
    }
    for (const now of [4060, 4093, 4126]) expect(sample(d, card, now).awaitingNextCard).toBe(true);
    expect(d.advance(4140).state).toBe('waiting');
  });

  it('cannot confirm a placement by counting a deadline check as another camera frame', () => {
    const d = new MotionDetector(10, 0.9995), card = printedCard(), next = printedCard(2);
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    expect(d.update(next, 66, 'card', true, true).awaitingNextCard).toBe(true);
    expect(d.update(next, 76, 'card', true, false).awaitingNextCard).toBe(true);
    expect(d.advance(80).state).toBe('waiting');
    expect(d.update(next, 99, 'card', true, true).awaitingNextCard).toBe(false);
    expect(d.advance(109).state).toBe('ready');
  });

  it.each([8, 248])('ignores changing camera noise and one-pixel vibration on background %i at ignore 95', background => {
    const d = new MotionDetector(10, 0.9995), card = printedCard(0, background, background);
    const first = sensorNoise(card, 1);
    sample(d, first, 0); sample(d, first, 33); expect(d.advance(43).state).toBe('ready'); d.consume();
    for (let frame = 2; frame < 62; frame++) {
      const unchanged = sensorNoise(shiftedFrame(card, frame % 3 - 1), frame, frame % 2 ? 8 : 16);
      expect(sample(d, unchanged, 66 + frame * 33)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    }
    // A real placement is still allowed after ignoring the noise.
    sample(d, coveredCard(card), 2200); sample(d, coveredCard(card), 2233);
    sample(d, card, 2266); sample(d, card, 2299);
    expect(d.advance(2309).state).toBe('ready');
  });

  it('does not rearm after one frame loses card detail and the unchanged card returns', () => {
    const d = new MotionDetector(10, 0.9995), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    d.update(emptyFrame(), 66, 'empty');
    for (const now of [99, 132, 165, 198]) expect(sample(d, card, now)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(d.advance(230).state).toBe('waiting');
  });

  it.each([0, 248])('recognizes low-contrast printed cards against background %i without requiring a contrasting border', background => {
    const card = lowContrastCard(background);
    expect(presence.detect(card)).toBe('card');
    expect(presence.detect(card.slice().reverse())).toBe('card');
  });

  it.each([0, 248])('rearms for local placements and identical artwork on background %i at maximum stillness tolerance', background => {
    const d = new MotionDetector(10, 1), first = printedCard(0, background, background);
    sample(d, first, 0); sample(d, first, 33); expect(d.advance(43).state).toBe('ready'); d.consume();
    expect(sample(d, first, 66).awaitingNextCard).toBe(true);
    // Only part of the card moves; the settled image is byte-for-byte identical.
    sample(d, coveredCard(first), 99);
    sample(d, coveredCard(first), 120);
    expect(sample(d, first, 153).awaitingNextCard).toBe(false);
    sample(d, first, 186); expect(d.advance(196).state).toBe('ready'); d.consume();
    expect(sample(d, first, 198).awaitingNextCard).toBe(true);
    const next = printedCard(1, background, background);
    sample(d, next, 231); sample(d, next, 264);
    expect(d.advance(274).state).toBe('ready'); d.consume();
    for (let now = 300; now <= 600; now += 30) expect(sample(d, next, now).state).toBe('waiting');
    // Two confirmed empty frames permit another copy of the same card.
    expect(sample(d, emptyFrame(background), 630).state).toBe('waiting');
    sample(d, emptyFrame(background), 660);
    sample(d, next, 693); sample(d, next, 726);
    expect(d.advance(736).state).toBe('ready');
  });

  it('does not rearm a stationary card because of lighting bands, sensor noise, or focus-only changes', () => {
    const d = new MotionDetector(10), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    const variations = [card.map((v, i) => v + i % 3 - 1), softenedFrame(card), card,
      ...Array.from({ length: 12 }, (_, phase) => flickeringFrame(card, phase / 2)),
      ...Array.from({ length: 12 }, (_, phase) => flickeringFrame(card, phase / 2, true)), card];
    variations.forEach((frame, index) => {
      expect(sample(d, frame, 66 + index * 33)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    });
  });

  it.each([0, 248])('rearms for a low-contrast card after a meaningful placement on background %i', background => {
    const d = new MotionDetector(10, 1), first = lowContrastCard(background), next = lowContrastCard(background);
    sample(d, first, 0); sample(d, first, 33); expect(d.advance(43).state).toBe('ready'); d.consume();
    sample(d, coveredCard(first), 50);
    sample(d, coveredCard(first), 83);
    expect(sample(d, next, 116).awaitingNextCard).toBe(false);
    sample(d, next, 149); expect(d.advance(159).state).toBe('ready');
  });

  it.each([1, 8, 144])('does not identify noise on an empty surface as a card (seed %s)', seed => {
    const frame = noisySurface(seed);
    expect(presence.detect(frame)).not.toBe('card');
    expect(presence.detect(frame.slice().reverse())).not.toBe('card');
  });
  it('detects a one-level pixel change at zero tolerance and still permits stillness', () => {
    const detector = new MotionDetector(100, 0);
    const card = printedCard();
    sample(detector, card, 0);
    expect(sample(detector, card, 33).state).toBe('stabilizing');
    const moved = card.slice();
    moved[0]--;
    expect(sample(detector, moved, 66).state).toBe('moving');
    expect(detector.deadline).toBeNull();
    expect(sample(detector, moved, 99).state).toBe('stabilizing');
    expect(detector.advance(199).state).toBe('ready');
    detector.consume();
    expect(sample(detector, moved, 232)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
  });

  it('ignores a one-pixel pattern shift at maximum tolerance without duplicating the card', () => {
    const detector = new MotionDetector(100, 1);
    const first = emptyFrame().map((_, index) => index % 2 ? 30 : 220);
    const moved = first.map(value => 250 - value);
    detector.update(first, 0, 'card');
    expect(detector.update(moved, 33, 'card')).toMatchObject({ score: 1, state: 'stabilizing' });
    expect(detector.update(first, 66, 'card').state).toBe('stabilizing');
    expect(detector.advance(133).state).toBe('ready');
    detector.consume();
    detector.update(first, 166, 'card');
    expect(detector.update(moved, 199, 'card')).toMatchObject({ score: 1, state: 'waiting', awaitingNextCard: true });
    detector.update(emptyFrame(), 232, 'empty');
    // Once averaged, the one-pixel checkerboard has no spatial structure to
    // distinguish from a plain frame, so it cannot prove physical removal.
    expect(detector.update(emptyFrame(), 265, 'empty').awaitingNextCard).toBe(true);
  });

  it('accumulates a slow placement against the captured frame rather than losing small per-frame changes', () => {
    const d = new MotionDetector(10, 0.9999), card = printedCard();
    sample(d, card, 0); sample(d, card, 33); d.advance(43); d.consume();
    for (let bottom = 35; bottom <= 90; bottom += 5) {
      const partial = card.slice();
      for (let y = 30; y < bottom; y++) partial.fill(145, y * 160 + 45, y * 160 + 115);
      sample(d, partial, 66 + (bottom - 35) / 5 * 33);
    }
    expect(d.advance(440).awaitingNextCard).toBe(false);
    expect(sample(d, card, 460).awaitingNextCard).toBe(false);
    sample(d, card, 493);
    expect(d.advance(503).state).toBe('ready');
  });

  it.each([248, 45])('distinguishes a silver-bordered card from a plain surface at brightness %i', level => {
    expect(presence.detect(emptyFrame(level))).toBe('empty');
    expect(presence.detect(printedCard(0, level))).toBe('card');
  });

  it.each([
    { left: 0, top: 0, right: 30, bottom: 55 },
    { left: 130, top: 0, right: 160, bottom: 55 },
    { left: 0, top: 65, right: 30, bottom: 120 },
    { left: 130, top: 65, right: 160, bottom: 120 },
  ])('recognizes a card near the corners of the preview', bounds => {
    const frame = printedCard(0, 248, 241, bounds);
    expect(presence.detect(frame)).toBe('card');
  });

  it('recognizes a shadowed bare surface in either orientation', () => {
    const surface = shadowedSurface();
    expect([presence.detect(surface), presence.detect(surface.slice().reverse())]).toEqual(['empty', 'empty']);
  });

  it('reads the flipped preview pixels in the same order as the saved photo', () => {
    const pixels = new Uint8ClampedArray([80, 80, 80, 255, 120, 120, 120, 255, 200, 200, 200, 255]);
    const gray = new Uint8Array(3);
    toLuma(pixels, gray, true);
    expect([...gray]).toEqual([200, 120, 80]);
  });

  it('does not mistake a smooth obstruction or an exposure shift for a card', () => {
    const obstructed = obstructedFrame();
    expect(presence.detect(obstructed)).toBe('uncertain');
    const d = new MotionDetector();
    for (let t = 0; t <= 900; t += 30) {
      const frame = t % 60 ? obstructed : emptyFrame(150 + t % 80);
      expect(sample(d, frame, t).state).toBe('waiting');
      expect(d.deadline).toBeNull();
    }
  });

  it('starts at zero on confirmed stillness and reaches full at the configured time', () => {
    const d = new MotionDetector(200), card = printedCard();
    expect(sample(d, card, 0).state).toBe('waiting');
    expect(sample(d, card, 33)).toMatchObject({ state: 'stabilizing', stability: 0 });
    expect(d.advance(133)).toMatchObject({ state: 'stabilizing', stability: 0.5 });
    expect(d.advance(233)).toMatchObject({ state: 'ready', stability: 1 });
  });

  it('restarts the countdown when a new frame moves', () => {
    const d = new MotionDetector(200), first = printedCard();
    const moved = printedCard(1, 0, 7);
    sample(d, first, 0); sample(d, first, 33);
    expect(sample(d, moved, 232).state).toBe('moving');
    expect(d.deadline).toBeNull();
    expect(sample(d, moved, 260).stability).toBe(0);
    expect(d.advance(459).state).toBe('stabilizing');
    expect(d.advance(460).state).toBe('ready');
  });

  it('starts the default countdown on the first quiet comparison, tolerating minor camera variation', () => {
    const d = new MotionDetector(), card = printedCard();
    d.update(card, 0, 'uncertain');
    const slightlyChanged = card.slice();
    slightlyChanged.fill(215, 0, 240);
    expect(sample(d, slightlyChanged, 33)).toMatchObject({ state: 'stabilizing', stability: 0 });
    expect(d.deadline).toBe(133);
    expect(d.advance(132).state).toBe('stabilizing');
    expect(d.advance(133).state).toBe('ready');
  });

  it('does not photograph the empty surface or repeat a stationary card before a replacement', () => {
    const d = new MotionDetector(10), card = printedCard(), empty = emptyFrame();
    sample(d, card, 0); sample(d, card, 33); expect(d.advance(43).state).toBe('ready');
    d.consume();
    for (const now of [66,99,132]) expect(sample(d, card, now)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(sample(d, empty, 165).state).toBe('waiting');
    expect(sample(d, empty, 198).state).toBe('waiting');
    expect(d.advance(220).state).toBe('waiting');
    sample(d, card, 231); sample(d, card, 264);
    expect(d.advance(274).state).toBe('ready');
  });

  it('waits for motion after a stack capture and still requires a visible, settled card', () => {
    const d = new MotionDetector(10), card = printedCard(), next = printedCard(1, 0, 7), empty = emptyFrame();
    sample(d, card, 0); sample(d, card, 33);
    expect(d.advance(43).state).toBe('ready');
    d.consume();
    expect(sample(d, card, 66)).toMatchObject({ state: 'waiting', awaitingNextCard: true });
    expect(d.advance(100).state).toBe('waiting');
    expect(sample(d, next, 110)).toMatchObject({ state: 'waiting', awaitingNextCard: true, placementPending: true });
    expect(sample(d, next, 143)).toMatchObject({ state: 'stabilizing', stability: 0 });
    expect(d.advance(153).state).toBe('ready');
    d.consume();
    expect(sample(d, empty, 176).state).toBe('waiting');
    expect(sample(d, empty, 209).state).toBe('waiting');
    expect(d.advance(250).state).toBe('waiting');
  });

  it.each([false,true])('supports removal and stacking in the same batch at tolerance 90 (flipped %s)', flipped => {
    const d = new MotionDetector(10,0.999), bounds = { left:10,top:12,right:150,bottom:108 };
    const orient = (frame:Uint8Array) => flipped ? frame.slice().reverse() : frame;
    const first=orient(printedCard(0,248,241,bounds)), second=orient(printedCard(1,248,241,bounds)), third=orient(printedCard(2,248,241,bounds));
    sample(d, first, 0); sample(d, first, 33); expect(d.advance(43).state).toBe('ready'); d.consume();
    expect(sample(d, first, 66).state).toBe('waiting');
    expect(sample(d, emptyFrame(), 99).state).toBe('waiting');
    expect(sample(d, emptyFrame(), 132).state).toBe('waiting');
    expect(d.advance(160).state).toBe('waiting');
    sample(d, second, 165); sample(d, second, 198); expect(d.advance(208).state).toBe('ready'); d.consume();
    expect(sample(d, second, 231).state).toBe('waiting');
    sample(d, third, 264); sample(d, third, 297); expect(d.advance(307).state).toBe('ready'); d.consume();
    expect(sample(d, third, 330).state).toBe('waiting');
  });

  it('cancels a countdown when the card disappears', () => {
    const d = new MotionDetector(200), card = printedCard();
    sample(d, card, 0); sample(d, card, 33);
    expect(sample(d, emptyFrame(), 232).state).toBe('waiting');
    expect(d.advance(233).state).toBe('waiting');
  });

  it('preserves the removal requirement on reset and across camera stalls', () => {
    const d = new MotionDetector(10), card = printedCard();
    d.consume(); d.reset();
    expect(sample(d, card, 0).awaitingNextCard).toBe(true);
    expect(sample(d, card, 1000).awaitingNextCard).toBe(true);
    expect(sample(d, card, 1033).state).toBe('waiting');
  });

  it('drops interrupted stability without firing from a frozen video frame', () => {
    const d = new MotionDetector(1000), card = printedCard();
    sample(d, card, 0); sample(d, card, 33);
    expect(d.advance(1033).state).toBe('waiting');
    expect(sample(d, card, 2000).state).toBe('waiting');
  });

  it('keeps a still countdown through small sensor noise and uniform exposure changes', () => {
    const d = new MotionDetector(100), card = printedCard(0, 220);
    sample(d, card, 0);
    for (const now of [33, 66, 99, 132]) {
      const adjusted = card.map((v, index) => v - now % 25 + index % 3);
      expect(sample(d, adjusted, now).state).toBe('stabilizing');
    }
    expect(d.advance(133).state).toBe('ready');
  });
});
