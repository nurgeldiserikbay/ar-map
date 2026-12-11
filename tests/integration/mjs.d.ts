// Types for the plain-JS modules this package imports (owned by ChatGPT; used as-is).
declare module '*/server/src/http.mjs' {
  import type { Server } from 'node:http';
  export function createMapServer(o: { db: { query(sql: string, args: unknown[]): Promise<{ rows: unknown[] }> }; maxConcurrent?: number; bodyTimeoutMs?: number }): Server;
}
declare module '*/contracts/sdk-anchor-client.mjs' {
  export const LOCAL_CONVENTION: string;
  export function createAnchorClient(o: { baseUrl: string; context: Record<string, unknown>; getToken: (s: AbortSignal) => Promise<string>; fetchImpl?: typeof fetch; timeoutMs?: number }): {
    create(input: unknown, signal?: AbortSignal): Promise<{ anchorId: string; replayed: boolean }>;
    resolve(id: string, signal?: AbortSignal): Promise<unknown>;
  };
}
