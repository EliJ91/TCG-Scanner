/** Estimate focus settling without confusing changing illumination with lens movement. */
export class FocusDetector {
  private previousSharpness?: number;
  private previousDistance?: number;
  private peakSharpness = 0;
  private settledFrames = 0;

  reset() {
    this.previousSharpness = this.previousDistance = undefined;
    this.peakSharpness = this.settledFrames = 0;
  }

  update(gray: Uint8Array, width: number, freshFrame: boolean, distance?: number) {
    const height = gray.length / width;
    let sharpness = 0, texturedRows = 0;
    for (let y = 1; y < height - 1; y++) {
      let detail = 0, sum = 0, squares = 0;
      for (let x = 1; x < width - 1; x++) {
        const index = y * width + x;
        const value = gray[index];
        sum += value;
        squares += value * value;
        // Horizontal detail is unaffected by horizontal rolling-light bands.
        const laplacian = 2 * value - gray[index - 1] - gray[index + 1];
        detail += laplacian * laplacian;
      }
      const variance = squares - sum * sum / (width - 2);
      if (variance >= (width - 2) * 4) {
        // Normalize each row independently so brightness/gain flicker cannot
        // dilute the focus score with unrelated changes across the frame.
        sharpness += detail / variance;
        texturedRows++;
      }
    }
    sharpness = texturedRows ? sharpness / texturedRows : 0;
    const previousSharpness = this.previousSharpness;
    const sharpnessSettled = previousSharpness !== undefined
      && Math.abs(sharpness - previousSharpness) <= Math.max(0.002, Math.max(sharpness, previousSharpness) * 0.2);
    const distanceTolerance = Math.max(0.001, Math.abs(distance ?? 0) * 0.005, Math.abs(this.previousDistance ?? 0) * 0.005);
    const lensMoving = distance !== undefined && this.previousDistance !== undefined
      && Math.abs(distance - this.previousDistance) > distanceTolerance;
    if (!sharpnessSettled || lensMoving) this.settledFrames = 0;
    else if (freshFrame) this.settledFrames++;
    this.previousSharpness = sharpness;
    this.previousDistance = distance;
    // Require a settled pair before retaining a reference: one noisy frame
    // must not raise the threshold permanently for an otherwise clear card.
    if (freshFrame && sharpnessSettled && !lensMoving) {
      this.peakSharpness = Math.max(this.peakSharpness, Math.min(previousSharpness!, sharpness));
    }
    // Hold a substantial blur drop, allowing smaller changes caused by flicker,
    // clipped highlights and video compression around the confirmed reference.
    return this.settledFrames > 0 && sharpness >= 0.008 && sharpness >= this.peakSharpness * 0.75;
  }
}
