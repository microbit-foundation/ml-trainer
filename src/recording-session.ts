/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { BufferedData, TimedXYZ } from "./buffered-data";
import { XYZData } from "./model";
import { DataWindow } from "./project-utils";
import type { RecordingWindow } from "./store";

export type RecordingSessionState =
  | {
      type: "countdown";
      /**
       * Index of the recording the countdown is for.
       */
      recording: number;
      stage: number;
    }
  | { type: "recording"; recording: number; window: RecordingWindow }
  | { type: "done" };

export interface RecordingSessionOptions {
  recordingsToCapture: number;
  /**
   * Record back to back after one countdown, rather than counting down
   * before each recording.
   */
  continuous: boolean;
}

export interface RecordingSessionDeps {
  buffer: BufferedData;
  dataWindow: DataWindow;
  countdownDurations: number[];
  /**
   * Called as each recording is captured, without waiting for earlier saves.
   */
  save(data: XYZData): Promise<void>;
  onState(state: RecordingSessionState): void;
  onProgress(percentage: number): void;
  recordingStarted(window: RecordingWindow): void;
  /**
   * The recording in this window ended early and wasn't kept.
   */
  recordingDiscarded(window: RecordingWindow): void;
}

/**
 * A recording had too few samples, typically because the micro:bit
 * disconnected.
 */
export class InsufficientDataError extends Error {}

/**
 * Wait until the time on the performance.now() clock, the clock used for
 * sample timestamps. Timers can fire marginally early on that clock, and every
 * sample before the time must have arrived when this resolves.
 */
export const sleepUntil = async (time: number, signal: AbortSignal) => {
  while (performance.now() < time) {
    await sleep(time - performance.now(), signal);
  }
};

export const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timeout);
      reject(signal.reason as Error);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Count down and record from the buffered samples, saving each recording as
 * it's captured.
 *
 * Continuous recordings are back to back: each starts at the previous one's
 * end, so they cover an unbroken span however long saving takes. Windows are
 * half-open, so no sample is in two recordings.
 *
 * Resolves once every recording is saved. Rejects with the signal's reason if
 * aborted, though recordings already captured still save, or with
 * InsufficientDataError.
 */
export const runRecordingSession = async (
  { recordingsToCapture, continuous }: RecordingSessionOptions,
  deps: RecordingSessionDeps,
  signal: AbortSignal
): Promise<void> => {
  const saves: Promise<void>[] = [];
  let previousEnd: number | undefined;
  let capturing: RecordingWindow | undefined;
  try {
    for (let recording = 0; recording < recordingsToCapture; recording++) {
      if (previousEnd === undefined) {
        deps.onProgress(0);
        for (const [stage, duration] of deps.countdownDurations.entries()) {
          deps.onState({ type: "countdown", recording, stage });
          await sleep(duration, signal);
        }
      }
      const start = previousEnd ?? performance.now();
      const window = { start, end: start + deps.dataWindow.duration };
      deps.onState({ type: "recording", recording, window });
      deps.recordingStarted(window);
      capturing = window;
      await recordWindow(window, deps, signal);

      const data = deps.buffer.getSamples(window.start, window.end);
      if (data.x.length < deps.dataWindow.minSamples) {
        throw new InsufficientDataError();
      }
      saves.push(deps.save(data));
      capturing = undefined;
      previousEnd = continuous ? window.end : undefined;
    }
  } finally {
    if (capturing) {
      deps.recordingDiscarded(capturing);
    }
  }
  await Promise.all(saves);
  signal.throwIfAborted();
  deps.onState({ type: "done" });
};

const recordWindow = async (
  window: RecordingWindow,
  deps: RecordingSessionDeps,
  signal: AbortSignal
) => {
  const duration = window.end - window.start;
  // Progress follows the samples, so it stalls if they stop arriving.
  const listener = (sample: TimedXYZ) =>
    deps.onProgress(
      Math.min(100, ((sample.timestamp - window.start) / duration) * 100)
    );
  deps.onProgress(0);
  deps.buffer.addListener(listener);
  try {
    await sleepUntil(window.end, signal);
  } finally {
    deps.buffer.removeListener(listener);
  }
  deps.onProgress(100);
};
