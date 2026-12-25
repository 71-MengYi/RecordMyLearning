import { computeNextAutoDue } from "./core/paths";

export interface TimerApi {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AutoCommitSchedulerOptions {
  getIntervalHours: () => number | null;
  getLastRunAt: () => number | undefined;
  run: () => Promise<void>;
  markRun: (at: number) => Promise<void> | void;
  now?: () => number;
  onChange?: () => void;
  timers?: TimerApi;
  onError?: (error: unknown) => void;
}

const MAX_TIMEOUT_MS = 2_147_000_000;

const defaultTimers: TimerApi = {
  setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  }
};

/**
 * Timer for automatic commit runs. The interval is entered by the user in
 * hours; the next run is based on `getLastRunAt() + interval`, so closing and
 * reopening Obsidian does not postpone an overdue automatic record forever.
 */
export class AutoCommitScheduler {
  private readonly getIntervalHours: () => number | null;
  private readonly getLastRunAt: () => number | undefined;
  private readonly run: () => Promise<void>;
  private readonly markRun: (at: number) => Promise<void> | void;
  private readonly now: () => number;
  private readonly onChange?: () => void;
  private readonly timers: TimerApi;
  private readonly onError?: (error: unknown) => void;
  private timer: unknown = null;
  private started = false;
  private running = false;
  private generation = 0;
  private dueAt: number | null = null;
  private plannedInitialDue: number | null = null;
  private plannedHours: number | null = null;

  constructor(options: AutoCommitSchedulerOptions) {
    this.getIntervalHours = options.getIntervalHours;
    this.getLastRunAt = options.getLastRunAt;
    this.run = options.run;
    this.markRun = options.markRun;
    this.now = options.now ?? Date.now;
    this.onChange = options.onChange;
    this.timers = options.timers ?? defaultTimers;
    this.onError = options.onError;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.schedule();
  }

  stop(): void {
    this.started = false;
    this.generation += 1;
    this.dueAt = null;
    this.plannedInitialDue = null;
    this.plannedHours = null;
    this.clearTimer();
    this.onChange?.();
  }

  reschedule(): void {
    if (!this.started) {
      this.dueAt = null;
      this.onChange?.();
      return;
    }
    // If a run is in progress, its finally block schedules the next timer with
    // the latest interval and run timestamp.
    if (this.running) return;
    this.schedule();
  }

  getNextDue(): number | null {
    return this.dueAt;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private notify(): void {
    try {
      this.onChange?.();
    } catch {
      // UI callbacks must never break the scheduler.
    }
  }

  private computeDue(hours: number, now: number): number | null {
    const lastRunAt = this.getLastRunAt();
    if (lastRunAt !== undefined) {
      this.plannedInitialDue = null;
      this.plannedHours = hours;
      return computeNextAutoDue(lastRunAt, hours, now);
    }
    if (this.plannedInitialDue !== null && this.plannedHours === hours) {
      return this.plannedInitialDue;
    }
    const due = computeNextAutoDue(undefined, hours, now);
    this.plannedInitialDue = due;
    this.plannedHours = hours;
    return due;
  }

  private schedule(): void {
    this.generation += 1;
    const generation = this.generation;
    this.clearTimer();
    const hours = this.getIntervalHours();
    if (!this.started || hours === null || !Number.isFinite(hours) || hours <= 0) {
      this.dueAt = null;
      this.plannedInitialDue = null;
      this.plannedHours = null;
      this.notify();
      return;
    }
    const now = this.now();
    const due = this.computeDue(hours, now);
    if (due === null) {
      this.dueAt = null;
      this.notify();
      return;
    }
    this.dueAt = due;
    const delay = Math.min(Math.max(0, due - now), MAX_TIMEOUT_MS);
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.handleTimer(generation);
    }, delay);
    this.notify();
  }

  private async handleTimer(generation: number): Promise<void> {
    if (!this.started || generation !== this.generation) return;
    const hours = this.getIntervalHours();
    if (hours === null || !Number.isFinite(hours) || hours <= 0) {
      this.dueAt = null;
      this.notify();
      return;
    }
    const now = this.now();
    const due = this.computeDue(hours, now);
    if (due === null) {
      this.dueAt = null;
      this.notify();
      return;
    }
    if (now < due) {
      this.schedule();
      return;
    }
    if (this.running) {
      this.schedule();
      return;
    }
    this.running = true;
    try {
      await this.run();
    } catch (error) {
      this.onError?.(error);
    }
    let runAt = this.now();
    if (this.started) {
      try {
        await this.markRun(runAt);
      } catch (error) {
        this.onError?.(error);
      }
      runAt = this.now();
    }
    this.running = false;
    // The attempt just completed; even if markRun failed, do not loop on the
    // old due timestamp. A fresh due is computed from lastRun or from now.
    this.plannedInitialDue = null;
    this.plannedHours = null;
    if (this.started) this.schedule();
    else {
      this.dueAt = null;
      this.notify();
    }
  }
}
