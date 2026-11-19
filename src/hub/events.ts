import type { EventType, HubEvent, Json } from "../shared/types.ts";

/** Numbers every event and keeps the last `bufferSize` for replay to reconnecting clients. */
export class EventHub {
  private buffer: HubEvent[] = [];
  private seq: number;
  private subs = new Set<(e: HubEvent) => void>();

  constructor(private bufferSize = 1000, startSeq = 0) { this.seq = startSeq; }

  get lastSeq() { return this.seq; }

  publish(type: EventType, data: Json): HubEvent {
    const e: HubEvent = { seq: ++this.seq, type, data };
    this.buffer.push(e);
    if (this.buffer.length > this.bufferSize) this.buffer.shift();
    for (const s of this.subs) {
      try { s(e); } catch { /* a broken subscriber must not stop others */ }
    }
    return e;
  }

  /** Events after `seq`, or "snapshot.required" when they are no longer (or never were) in the buffer. */
  since(seq: number): HubEvent[] | "snapshot.required" {
    if (seq > this.seq) return "snapshot.required";
    const first = this.seq - this.buffer.length + 1; // oldest seq still buffered
    if (seq < first - 1) return "snapshot.required";
    return this.buffer.filter((e) => e.seq > seq);
  }

  subscribe(fn: (e: HubEvent) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
}
