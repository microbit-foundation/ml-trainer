/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { BufferedData } from "./buffered-data";
import { XYZData } from "./model";
import { currentDataWindow as dataWindow } from "./project-utils";
import {
  InsufficientDataError,
  RecordingSessionDeps,
  RecordingSessionState,
  runRecordingSession,
} from "./recording-session";
import { RecordingWindow } from "./store";

const countdownDurations = [1, 500, 500, 500, 1000];
const countdownMs = countdownDurations.reduce((a, b) => a + b);
const sampleIntervalMs = 20;

describe("runRecordingSession", () => {
  let buffer: BufferedData;
  let save: Mock<(data: XYZData) => Promise<void>>;
  let recordingStarted: Mock<(window: RecordingWindow) => void>;
  let recordingDiscarded: Mock<(window: RecordingWindow) => void>;
  let states: RecordingSessionState[];
  let deps: RecordingSessionDeps;
  let sampling: ReturnType<typeof setInterval>;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "performance",
      ],
    });
    buffer = new BufferedData(512);
    // Samples numbered in x so tests can check none are lost or repeated.
    let n = 0;
    sampling = setInterval(
      () => buffer.addSample({ x: n++, y: 0, z: 0 }, performance.now()),
      sampleIntervalMs
    );
    save = vi.fn(() => Promise.resolve());
    recordingStarted = vi.fn();
    recordingDiscarded = vi.fn();
    states = [];
    deps = {
      buffer,
      dataWindow,
      countdownDurations,
      save,
      onState: (s) => states.push(s),
      onProgress: () => {},
      recordingStarted,
      recordingDiscarded,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const savedXs = () => save.mock.calls.flatMap(([data]) => data.x);

  it("records continuous windows back to back, however slow saving is", async () => {
    // Slower to save than a recording takes, so saves overlap.
    save.mockImplementation(
      () => new Promise((r) => setTimeout(r, dataWindow.duration * 1.5))
    );
    const controller = new AbortController();
    const session = runRecordingSession(
      { recordingsToCapture: 10, continuous: true },
      deps,
      controller.signal
    );
    await vi.advanceTimersByTimeAsync(countdownMs + 12 * dataWindow.duration);
    await session;

    const windows = recordingStarted.mock.calls.map(([w]) => w);
    expect(windows).toHaveLength(10);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i].start).toBe(windows[i - 1].end);
    }
    expect(states.filter((s) => s.type === "countdown")).toHaveLength(
      countdownDurations.length
    );
    const xs = savedXs();
    expect(xs).toEqual(xs.map((_, i) => xs[0] + i));
    expect(states[states.length - 1]).toEqual({ type: "done" });
    expect(recordingDiscarded).not.toHaveBeenCalled();
  });

  it("counts down before each recording when not continuous", async () => {
    let progress: number | undefined;
    const progressDuringCountdowns: (number | undefined)[] = [];
    deps.onProgress = (p) => (progress = p);
    deps.onState = (s) => {
      states.push(s);
      if (s.type === "countdown") {
        progressDuringCountdowns.push(progress);
      }
    };
    const session = runRecordingSession(
      { recordingsToCapture: 3, continuous: false },
      deps,
      new AbortController().signal
    );
    await vi.advanceTimersByTimeAsync(3 * (countdownMs + dataWindow.duration));
    await session;

    expect(save).toHaveBeenCalledTimes(3);
    expect(states.filter((s) => s.type === "countdown")).toHaveLength(
      3 * countdownDurations.length
    );
    expect(progressDuringCountdowns.every((p) => p === 0)).toBe(true);
  });

  it("stops recording when aborted but still saves what was captured", async () => {
    let finishSave!: () => void;
    save.mockImplementation(() => new Promise((r) => (finishSave = r)));
    const controller = new AbortController();
    const session = runRecordingSession(
      { recordingsToCapture: 10, continuous: true },
      deps,
      controller.signal
    );
    const rejected = expect(session).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(countdownMs + 1.5 * dataWindow.duration);
    expect(save).toHaveBeenCalledTimes(1);

    controller.abort();
    await rejected;
    // The window in progress is discarded; the captured one is kept.
    const [kept, inProgress] = recordingStarted.mock.calls.map(([w]) => w);
    expect(recordingDiscarded).toHaveBeenCalledExactlyOnceWith(inProgress);
    expect(recordingDiscarded).not.toHaveBeenCalledWith(kept);

    finishSave();
    await vi.advanceTimersByTimeAsync(5 * dataWindow.duration);
    expect(save).toHaveBeenCalledTimes(1);
    expect(recordingStarted).toHaveBeenCalledTimes(2);
  });

  it("fails if a recording has too few samples", async () => {
    clearInterval(sampling);
    const session = runRecordingSession(
      { recordingsToCapture: 1, continuous: false },
      deps,
      new AbortController().signal
    );
    const rejected = expect(session).rejects.toBeInstanceOf(
      InsufficientDataError
    );
    await vi.advanceTimersByTimeAsync(countdownMs + dataWindow.duration);
    await rejected;
    expect(save).not.toHaveBeenCalled();
    expect(recordingDiscarded).toHaveBeenCalledExactlyOnceWith(
      recordingStarted.mock.calls[0][0]
    );
  });
});
