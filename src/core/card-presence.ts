export type CardPresence = 'card' | 'empty' | 'uncertain';

export const previewWidth = 160;
export const previewHeight = 120;
const columns = 10, rows = 8, tileWidth = previewWidth / columns, tileHeight = previewHeight / rows;
const corners = [0, columns - 1, (rows - 1) * columns, rows * columns - 1];

function localDetail(before: number, center: number, after: number) {
  const rise = center - before, fall = center - after;
  return rise * fall > 0 ? Math.min(Math.abs(rise), Math.abs(fall)) : 0;
}

function coherentEdge(center: number, before: number, after: number) {
  return center * before > 0 && center * after > 0
    && Math.min(Math.abs(center), Math.abs(before), Math.abs(after)) > 3 ? 1 : 0;
}

/** Looks for printed detail against the surrounding surface anywhere in the preview. */
export class CardPresenceDetector {
  private means = new Float32Array(columns * rows);
  private details = new Float32Array(columns * rows);
  private coherence = new Float32Array(columns * rows);

  get brightnessPattern() { return this.means; }

  detect(gray: Uint8Array): CardPresence {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        let sum = 0, detail = 0, coherent = 0, samples = 0;
        for (let y = row * tileHeight + 2; y + 2 < (row + 1) * tileHeight; y += 2) {
          // Sample both column parities so a half-turn preserves the measurements.
          for (let x = col * tileWidth + 2; x + 2 < (col + 1) * tileWidth; x++) {
            const index = y * previewWidth + x, value = gray[index];
            sum += value;
            detail += localDetail(gray[index - 2], value, gray[index + 2]);
            detail += localDetail(gray[index - 2 * previewWidth], value, gray[index + 2 * previewWidth]);
            // Printed edges continue into neighboring rows/columns. Random
            // sensor noise and smooth surfaces do not form the same structure.
            coherent += coherentEdge(gray[index + 2] - gray[index - 2],
              gray[index - previewWidth + 2] - gray[index - previewWidth - 2],
              gray[index + previewWidth + 2] - gray[index + previewWidth - 2]);
            coherent += coherentEdge(gray[index + 2 * previewWidth] - gray[index - 2 * previewWidth],
              gray[index - 1 + 2 * previewWidth] - gray[index - 1 - 2 * previewWidth],
              gray[index + 1 + 2 * previewWidth] - gray[index + 1 - 2 * previewWidth]);
            samples++;
          }
        }
        this.means[row * columns + col] = sum / samples;
        this.details[row * columns + col] = detail / (samples * 2);
        this.coherence[row * columns + col] = coherent / (samples * 2);
      }
    }

    let dark = 255, light = 0, surfaceDetail = 0;
    for (const index of corners) {
      dark = Math.min(dark, this.means[index]);
      light = Math.max(light, this.means[index]);
      surfaceDetail += this.details[index] / 4;
    }
    const surfaceLevels = corners.map(index => this.means[index]).sort((a, b) => a - b);
    const surfaceMean = (surfaceLevels[1] + surfaceLevels[2]) / 2;
    let different = 0, contrasting = 0, textured = 0, firstRow = -1, firstCol = -1;
    let variedRows = false, variedCols = false;
    let structured = 0, structureRow = -1, structureCol = -1, structureRows = false, structureCols = false;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const index = row * columns + col, mean = this.means[index], detail = this.details[index];
        const printed = detail > Math.max(3.5, surfaceDetail + 2.5);
        // Illustrations and sparse text contain long coherent edges without
        // dense pixel peaks. Keep the edge agreement strict, while allowing
        // those smoother printed regions on a white/silver card.
        if (detail > 0.4 && this.coherence[index] > 0.4) {
          if (structured === 0) { structureRow = row; structureCol = col; }
          structureRows ||= row !== structureRow;
          structureCols ||= col !== structureCol;
          structured++;
        }
        if (printed || mean < dark - 18 || mean > light + 18) different++;
        if (Math.abs(mean - surfaceMean) > 18) contrasting++;
        if (!printed) continue;
        if (textured === 0) { firstRow = row; firstCol = col; }
        variedRows ||= row !== firstRow;
        variedCols ||= col !== firstCol;
        textured++;
      }
    }
    if (different >= 6 && contrasting >= 2 && textured >= 4 && variedRows && variedCols) return 'card';
    // A white or dark card may match its surface or fill the corner samples.
    // Sufficient printed structure is evidence without a contrasting border.
    if (structured >= 4 && structureRows && structureCols) return 'card';
    if (different <= 1) return 'empty';
    return 'uncertain';
  }
}
