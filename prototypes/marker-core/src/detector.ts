/**
 * Thin typed wrapper around js-aruco2 (MIT, https://github.com/damianofalcioni/js-aruco2).
 * Dictionary ARUCO_MIP_36h12: 250 ids, minimum Hamming distance 12 → very low
 * false-positive rate, which matters more here than the number of ids.
 */
import aruco from 'js-aruco2';
import type { Pt } from './pose.ts';

export const DICTIONARY = 'ARUCO_MIP_36h12';

export interface Detection {
  id: number;
  corners: Pt[];
  hammingDistance: number;
}

interface ArucoModule {
  AR: {
    Detector: new (cfg?: { dictionaryName?: string; maxHammingDistance?: number }) => {
      /** Work images; plain arrays unless replaced. */
      grey: { data: ArrayLike<number> };
      thres: { data: ArrayLike<number> };
      binary: ArrayLike<number>;
      detectImage(w: number, h: number, data: Uint8ClampedArray | Uint8Array): { id: number; corners: Pt[]; hammingDistance: number }[];
    };
    Dictionary: new (name: string) => { generateSVG(id: number): string; markSize: number; codeList: string[] };
  };
}

const AR = (aruco as unknown as ArucoModule).AR;

export class MarkerDetector {
  private readonly det;
  private size = '';
  constructor(maxHammingDistance = 2) {
    // Accept at most 2 bit errors although the dictionary tolerates more: fewer false ids.
    this.det = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance });
  }

  /** `rgba` is width×height×4, rows top → bottom. */
  detect(width: number, height: number, rgba: Uint8ClampedArray | Uint8Array): Detection[] {
    if (this.size !== `${width}x${height}`) {
      // Typed work images of exactly this size (the library reads their length); same results, faster.
      this.size = `${width}x${height}`;
      this.det.grey.data = new Uint8Array(width * height);
      this.det.thres.data = new Uint8Array(width * height);
      this.det.binary = new Int32Array((width + 2) * (height + 2));
    }
    return this.det.detectImage(width, height, rgba).map((m) => ({
      id: m.id,
      corners: m.corners.map((c) => ({ x: c.x, y: c.y })),
      hammingDistance: m.hammingDistance,
    }));
  }
}

/** Printable SVG of a marker (black square = the physical size to enter in the app; white quiet zone included). */
export function markerSvg(id: number): string {
  return new AR.Dictionary(DICTIONARY).generateSVG(id);
}

/** Bit grid of a marker including the black border: markSize×markSize, 1 = white. */
export function markerGrid(id: number): number[][] {
  const d = new AR.Dictionary(DICTIONARY);
  const code = d.codeList[id];
  if (code === undefined) throw new RangeError(`no marker ${id}`);
  const n = d.markSize;
  const inner = n - 2;
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => (r === 0 || c === 0 || r === n - 1 || c === n - 1 ? 0 : code[(r - 1) * inner + (c - 1)] === '1' ? 1 : 0)),
  );
}
