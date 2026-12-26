/**
 * The phone lab must run the build that is live on the site. On 2026-12-21/23 both phones ran
 * a tab restored from before a fix (the reports lacked its fields), because a mobile browser
 * brings a background tab back without loading it again. The page now asks the site for
 * version.json (written by prototypes/web/build.sh) when it opens, when it comes back to the
 * front and before a test starts, and loads itself again when the site has a newer build.
 */

/** This page's build id (VITE_ARMAP_BUILD at build time); 'dev' for local runs. */
export const PAGE_BUILD: string = (import.meta.env?.VITE_ARMAP_BUILD as string | undefined) || 'dev';

/** Whether the page must reload: the site serves another build and this one is not a dev build. */
export function isStale(pageBuild: string, liveBuild: string | null | undefined): boolean {
  return pageBuild !== 'dev' && typeof liveBuild === 'string' && liveBuild.length > 0 && liveBuild !== pageBuild;
}

/** The live build id from version.json next to the page; null when it can't be read. */
export async function liveBuild(fetchFn: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchFn(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === 'string' ? j.build : null;
  } catch {
    return null;
  }
}
