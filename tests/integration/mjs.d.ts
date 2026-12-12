// Types for the plain-JS modules this package imports (reference clients and server).
declare module '*/server/src/http.mjs' {
  import type { Server } from 'node:http';
  export function createMapServer(o: { db: { query(sql: string, args: unknown[]): Promise<{ rows: unknown[] }> }; maxConcurrent?: number; bodyTimeoutMs?: number }): Server;
}
declare module '*/contracts/sdk-anchor-client.mjs' {
  export const LOCAL_CONVENTION: string;
  export function createAnchorClient(o: { baseUrl: string; context: Record<string, unknown>; getToken: (s: AbortSignal) => Promise<string>; fetchImpl?: typeof fetch; timeoutMs?: number }): {
    create(input: unknown, signal?: AbortSignal): Promise<{ anchorId: string; replayed: boolean }>;
    resolve(id: string, signal?: AbortSignal): Promise<unknown>;
    update(input: unknown, signal?: AbortSignal): Promise<{ anchorId: string; anchorVersion: string; deleted: boolean }>;
    remove(input: unknown, signal?: AbortSignal): Promise<{ anchorId: string; anchorVersion: string; deleted: boolean }>;
  };
}
declare module '*/contracts/spatial-sync-client.mjs' {
  export function createSpatialSyncClient(o: { baseUrl: string; context: Record<string, unknown>; getToken: (s: AbortSignal) => Promise<string>; fetchImpl?: typeof fetch; timeoutMs?: number; maxAnchors?: number; maxPages?: number }): {
    snapshot(): { status: string; cursor: string | null; anchors: readonly unknown[] };
    refresh(signal?: AbortSignal): Promise<{ status: string; cursor: string | null; anchors: readonly unknown[] }>;
    close(): void;
  };
}
