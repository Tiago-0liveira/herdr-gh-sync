/** A clock tests drive by hand: sleep() records the wait and advances time at once. */
export class FakeClock {
  private t: number;
  sleeps: number[] = [];
  constructor(start: string | number = "2026-11-19T12:00:00Z") { this.t = typeof start === "number" ? start : Date.parse(start); }
  now(): Date { return new Date(this.t); }
  async sleep(ms: number): Promise<void> { this.sleeps.push(ms); this.t += ms; }
  advance(ms: number) { this.t += ms; }
}
