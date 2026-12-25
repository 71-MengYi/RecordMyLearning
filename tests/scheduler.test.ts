import { describe, expect, it } from "vitest";
import { AutoCommitScheduler, type TimerApi } from "../src/auto-scheduler";

class ManualTimers implements TimerApi {
  private nextId = 1;
  private tasks = new Map<number, { at: number; handler: () => void }>();
  now = 0;

  setTimeout(handler: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.now + ms, handler });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  get pending(): Array<{ at: number }> {
    return [...this.tasks.values()].map((task) => ({ at: task.at }));
  }

  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (;;) {
      const due = [...this.tasks.entries()]
        .filter(([, task]) => task.at <= this.now)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, task] = due;
      this.tasks.delete(id);
      task.handler();
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}

function harness(options: { hours: number | null; lastRun?: number }) {
  const timers = new ManualTimers();
  timers.now = 10_000_000;
  let hours = options.hours;
  let lastRun = options.lastRun;
  let runs = 0;
  const runAt: number[] = [];
  const errors: unknown[] = [];
  const scheduler = new AutoCommitScheduler({
    getIntervalHours: () => hours,
    getLastRunAt: () => lastRun,
    run: async () => {
      runs += 1;
    },
    markRun: (at) => {
      lastRun = at;
      runAt.push(at);
    },
    now: () => timers.now,
    timers,
    onError: (error) => errors.push(error)
  });
  return {
    scheduler,
    timers,
    runAt,
    errors,
    get runs() {
      return runs;
    },
    get lastRun() {
      return lastRun;
    },
    setHours(value: number | null) {
      hours = value;
    }
  };
}

describe("AutoCommitScheduler", () => {
  it("does nothing while the interval is disabled", async () => {
    const h = harness({ hours: null });
    h.scheduler.start();
    expect(h.scheduler.getNextDue()).toBeNull();
    expect(h.timers.pending).toHaveLength(0);
    await h.timers.advance(86_400_000);
    expect(h.runs).toBe(0);
  });

  it("schedules the first run one interval after start and repeats using the manual hour interval", async () => {
    const h = harness({ hours: 2 });
    h.scheduler.start();
    expect(h.scheduler.getNextDue()).toBe(10_000_000 + 2 * 3_600_000);
    expect(h.timers.pending).toEqual([{ at: 10_000_000 + 2 * 3_600_000 }]);
    await h.timers.advance(2 * 3_600_000);
    expect(h.runs).toBe(1);
    expect(h.runAt).toEqual([10_000_000 + 2 * 3_600_000]);
    expect(h.scheduler.getNextDue()).toBe(10_000_000 + 4 * 3_600_000);
    await h.timers.advance(10_000);
    expect(h.runs).toBe(1);
    await h.timers.advance(2 * 3_600_000 - 10_000);
    expect(h.runs).toBe(2);
    expect(h.errors).toEqual([]);
  });

  it("supports fractional manual hour values such as 0.5", async () => {
    const h = harness({ hours: 0.5 });
    h.scheduler.start();
    await h.timers.advance(1_800_000);
    expect(h.runs).toBe(1);
  });

  it("fires an overdue run immediately after reopening and resumes from the actual run time", async () => {
    const h = harness({ hours: 1, lastRun: 9_000_000 - 7_200_000 });
    h.scheduler.start();
    expect(h.timers.pending).toEqual([{ at: 10_000_000 }]);
    await h.timers.advance(0);
    expect(h.runs).toBe(1);
    expect(h.runAt).toEqual([10_000_000]);
    expect(h.scheduler.getNextDue()).toBe(10_000_000 + 3_600_000);
  });

  it("caps very long timeouts and re-evaluates when waking up early", async () => {
    const h = harness({ hours: 720 });
    h.scheduler.start();
    const delay = 720 * 3_600_000;
    expect(delay).toBeGreaterThan(2_147_000_000);
    expect(h.timers.pending).toEqual([{ at: 10_000_000 + 2_147_000_000 }]);
    await h.timers.advance(2_147_000_000);
    expect(h.runs).toBe(0);
    expect(h.scheduler.getNextDue()).toBe(10_000_000 + delay);
    expect(h.timers.pending[0]!.at).toBe(10_000_000 + delay);
    await h.timers.advance(delay - 2_147_000_000);
    expect(h.runs).toBe(1);
  });

  it("reschedules when the interval changes and stops cleanly when disabled", async () => {
    const h = harness({ hours: 5 });
    h.scheduler.start();
    h.setHours(1);
    h.timers.now += 1000;
    h.scheduler.reschedule();
    expect(h.scheduler.getNextDue()).toBe(10_001_000 + 3_600_000);
    h.setHours(null);
    h.scheduler.reschedule();
    expect(h.scheduler.getNextDue()).toBeNull();
    expect(h.timers.pending).toHaveLength(0);
    await h.timers.advance(20_000_000);
    expect(h.runs).toBe(0);
  });

  it("keeps scheduling even if a run throws, and records the attempt time", async () => {
    const timers = new ManualTimers();
    timers.now = 0;
    let lastRun: number | undefined;
    const errors: unknown[] = [];
    const scheduler = new AutoCommitScheduler({
      getIntervalHours: () => 1,
      getLastRunAt: () => lastRun,
      run: async () => {
        throw new Error("boom");
      },
      markRun: (at) => {
        lastRun = at;
      },
      now: () => timers.now,
      timers,
      onError: (error) => errors.push(error)
    });
    scheduler.start();
    await timers.advance(3_600_000);
    expect(errors).toHaveLength(1);
    expect(lastRun).toBe(3_600_000);
    expect(scheduler.getNextDue()).toBe(7_200_000);
  });
});
