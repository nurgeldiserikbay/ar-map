/**
 * People, pets and vehicles do not belong in a map or a place print: they are
 * gone the next time someone looks, and points on them make relocalisation
 * fail or snap to the wrong spot.
 *
 * Segmenter-free: the game (or its worker) runs any segmenter on a small
 * camera frame and turns its category mask into a mover mask with
 * `moverClasses` + `moverMask`. AR Map then
 *  - drops the corners of a place print that lie on movers (`stripMovers`);
 *  - votes per map point: `MapBuilder.markMovers(mask, frameW, frameH, tMs)`
 *    after ingesting that frame's snapshot. Points seen on movers in at least
 *    half of their checks are not exported (filtered.onMover).
 *
 * Harvested from the owner's Virtual World game (room/movers.ts, 2026-12-14)
 * and made generic. Furniture is not a mover: it is part of the room.
 */
import type { PlacePrint } from './place-print.ts';
import { DESC_WORDS } from './descriptor.ts';

/** PASCAL VOC classes (DeepLab v3) that move about. */
export const MOVER_LABELS = ['person', 'car', 'bus', 'bicycle', 'motorbike', 'cat', 'dog', 'horse', 'cow', 'sheep', 'bird', 'train', 'boat', 'aeroplane'];

/** 1 = mover, row by row. Any size: lookups are by fraction of the picture. */
export interface MoverMask {
  w: number;
  h: number;
  data: Uint8Array;
}

/** Which classes of a segmenter are movers (by label, case-insensitive). */
export function moverClasses(labels: string[], movers: string[] = MOVER_LABELS): boolean[] {
  const s = new Set(movers.map((m) => m.toLowerCase()));
  return labels.map((l) => s.has(l.toLowerCase()));
}

/** A mover mask from a category mask. */
export function moverMask(categories: ArrayLike<number>, w: number, h: number, isMover: boolean[]): MoverMask {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = isMover[categories[i]!] ? 1 : 0;
  return { w, h, data };
}

/** Grows the mask by `r` cells (square): edges of people blur into the background. */
export function dilateMask(m: MoverMask, r: number): MoverMask {
  if (r <= 0) return m;
  const { w, h } = m;
  // Separable: rows, then columns.
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!m.data[y * w + x]) continue;
      for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) tmp[y * w + xx] = 1;
    }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!tmp[y * w + x]) continue;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) out[yy * w + x] = 1;
    }
  return { w, h, data: out };
}

/** Is pixel (x, y) of a `frameW` × `frameH` picture on a mover? */
export function onMover(m: MoverMask, x: number, y: number, frameW: number, frameH: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const cx = Math.min(m.w - 1, Math.max(0, Math.floor((x / frameW) * m.w)));
  const cy = Math.min(m.h - 1, Math.max(0, Math.floor((y / frameH) * m.h)));
  return m.data[cy * m.w + cx] === 1;
}

/** The print without the corners on movers. `frameW/H`: size of the image the print's corners are in. */
export function stripMovers(p: PlacePrint, mask: MoverMask, frameW: number, frameH: number, grow = 2): PlacePrint & { removed: number } {
  const m = dilateMask(mask, grow);
  const n = p.pts.length / 2;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) if (!onMover(m, p.pts[2 * i]!, p.pts[2 * i + 1]!, frameW, frameH)) keep.push(i);
  const pts = new Float32Array(keep.length * 2);
  const desc = new Uint32Array(keep.length * DESC_WORDS);
  keep.forEach((i, j) => {
    pts[2 * j] = p.pts[2 * i]!;
    pts[2 * j + 1] = p.pts[2 * i + 1]!;
    desc.set(p.desc.subarray(i * DESC_WORDS, (i + 1) * DESC_WORDS), j * DESC_WORDS);
  });
  return { ...p, pts, desc, removed: n - keep.length };
}
