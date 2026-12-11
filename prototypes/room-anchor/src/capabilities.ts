/**
 * Records what the browser/device actually offers, so results are reported per
 * device and unsupported modes are documented instead of silently failing
 * (gate G1 in docs/collaboration.md).
 */

export const REQUIRED_FEATURES = ['hit-test', 'local-floor'] as const;
export const OPTIONAL_FEATURES = ['anchors', 'dom-overlay', 'camera-access'] as const;

export interface DeviceInfo {
  model: string;
  os?: string;
  browser?: string;
}

export interface CapabilityReport {
  t: string;
  secureContext: boolean;
  webxr: boolean;
  immersiveAr: boolean | null;
  device: DeviceInfo;
  userAgent: string;
  /** Filled after a session starts. */
  enabledFeatures: string[] | null;
  /** WebXR anchors with persistent handles (not expected on Chrome Android; checked, not assumed). */
  persistentAnchorsApi: boolean | null;
  notes: string[];
}

interface UADataLike {
  getHighEntropyValues?(hints: string[]): Promise<Record<string, unknown>>;
  platform?: string;
}

export async function deviceInfo(): Promise<DeviceInfo> {
  const uad = (navigator as Navigator & { userAgentData?: UADataLike }).userAgentData;
  let model = '';
  let os: string | undefined;
  let browser: string | undefined;
  if (uad?.getHighEntropyValues) {
    try {
      const v = await uad.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']);
      if (typeof v['model'] === 'string') model = v['model'];
      if (typeof v['platform'] === 'string') os = `${v['platform']} ${String(v['platformVersion'] ?? '')}`.trim();
      const list = v['fullVersionList'];
      if (Array.isArray(list)) {
        const b = list.find((x: { brand?: string }) => /Chrome|Samsung|Edge|Opera/.test(x.brand ?? '') && !/Not/.test(x.brand ?? ''));
        if (b) browser = `${b.brand} ${b.version}`;
      }
    } catch {
      /* user agent client hints unavailable */
    }
  }
  if (!model) {
    // Fallback: Android UA strings look like "...; SM-A515F Build/..." or "...; K)" when reduced.
    const m = /Android [^;]+; ([^;)]+?)(?: Build|\))/.exec(navigator.userAgent);
    model = m?.[1] && m[1] !== 'K' ? m[1] : 'unknown';
  }
  return { model, ...(os ? { os } : {}), ...(browser ? { browser } : {}) };
}

export async function probeCapabilities(): Promise<CapabilityReport> {
  const notes: string[] = [];
  const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
  let immersiveAr: boolean | null = null;
  if (xr) {
    try {
      immersiveAr = await xr.isSessionSupported('immersive-ar');
    } catch (e) {
      notes.push(`isSessionSupported failed: ${String(e)}`);
    }
  } else {
    notes.push('navigator.xr is missing (iOS Safari, Firefox, or insecure context)');
  }
  if (!window.isSecureContext) notes.push('not a secure context: use https or localhost via adb reverse');
  return {
    t: new Date().toISOString(),
    secureContext: window.isSecureContext,
    webxr: !!xr,
    immersiveAr,
    device: await deviceInfo(),
    userAgent: navigator.userAgent,
    enabledFeatures: null,
    persistentAnchorsApi: null,
    notes,
  };
}

export function recordSessionFeatures(report: CapabilityReport, session: XRSession): void {
  const enabled = (session as XRSession & { enabledFeatures?: readonly string[] }).enabledFeatures;
  report.enabledFeatures = enabled ? [...enabled] : null;
  if (!enabled) report.notes.push('session.enabledFeatures not exposed; optional features unknown');
  report.persistentAnchorsApi = typeof (session as unknown as Record<string, unknown>)['restorePersistentAnchor'] === 'function';
}
