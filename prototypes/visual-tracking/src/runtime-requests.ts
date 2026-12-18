/** Correlated worker RPCs have a bounded lifetime; late replies are ignored. */
export class PendingVoRequests<T> {
  private readonly waiting = new Map<number, { resolve: (value: T | null) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly timeoutMs: number, private readonly report: (message: string) => void) {}

  request(id: number, send: () => void): Promise<T | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.complete(id, null, 'worker request timed out'), this.timeoutMs);
      this.waiting.set(id, { resolve, timer });
      try { send(); }
      catch { this.complete(id, null, 'worker request could not be sent'); }
    });
  }

  complete(id: number, value: T | null, error?: string): void {
    const entry = this.waiting.get(id);
    if (!entry) return;
    this.waiting.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(error ? null : value);
    if (error) this.report(error);
  }

  cancelAll(): void {
    for (const id of this.waiting.keys()) this.complete(id, null);
  }
}
