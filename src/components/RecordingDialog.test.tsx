/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { BufferedData } from "../buffered-data";
import { RecordingWindow } from "../store";
import RecordingDialog, { RecordingOptions } from "./RecordingDialog";

const dataWindow = { duration: 990, minSamples: 44 };
const countdownMs = 1 + 500 + 500 + 500 + 1000;
const sampleIntervalMs = 20;

interface Mocks {
  state: Record<string, unknown>;
  buffer: unknown;
}

const mocks = vi.hoisted((): Mocks => ({ state: {}, buffer: undefined }));

vi.mock("../store", () => ({
  useStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector(mocks.state),
}));

vi.mock("../buffered-data-hooks", () => ({
  useBufferedData: () => mocks.buffer,
}));

vi.mock("@microbit/ui", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Modal: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
      isOpen ? <div>{children}</div> : null,
    ModalHeader: Pass,
    ModalBody: Pass,
    ModalFooter: Pass,
    VStack: Pass,
    Text: Pass,
    ProgressBar: () => null,
    ModalCloseButton: () => null,
    Button: ({
      children,
      onPress,
    }: {
      children: ReactNode;
      onPress: () => void;
    }) => <button onClick={onPress}>{children}</button>,
    token: () => "",
    // A new function each render: recording mustn't depend on the
    // identity of callbacks staying the same.
    useToast: () => () => {},
  };
});

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

// Small steps, each in its own act(), so React renders and runs effects
// (which schedule the next countdown stage or recording) as time passes.
const advance = async (ms: number) => {
  for (let elapsed = 0; elapsed < ms; elapsed += 10) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(10, ms - elapsed));
    });
  }
};

describe("RecordingDialog", () => {
  let buffer: BufferedData;
  let recordingStarted: Mock<(window: RecordingWindow) => void>;
  let addActionRecording: Mock<
    (actionId: string, recording: { data: { x: number[] } }) => Promise<void>
  >;
  let onClose: Mock<() => void>;
  let sampleCounter: number;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
        "performance",
      ],
    });
    buffer = new BufferedData(512);
    recordingStarted = vi.fn();
    addActionRecording = vi.fn(() => Promise.resolve());
    onClose = vi.fn();
    mocks.buffer = buffer;
    mocks.state = {
      dataWindow,
      recordingStarted,
      recordingStopped: vi.fn(),
      addActionRecording,
    };
    // Samples numbered in x so tests can check none are lost or repeated.
    sampleCounter = 0;
    setInterval(() => {
      buffer.addSample({ x: sampleCounter++, y: 0, z: 0 }, performance.now());
    }, sampleIntervalMs);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderDialog = (options: RecordingOptions) =>
    render(
      <IntlProvider locale="en" messages={{}} onError={() => {}}>
        <RecordingDialog
          isOpen
          onClose={onClose}
          actionName="Wave"
          actionId="action-1"
          onRecordingComplete={() => {}}
          recordingOptions={options}
        />
      </IntlProvider>
    );

  it("records continuous windows back to back despite slow saves", async () => {
    addActionRecording.mockImplementation(
      () => new Promise<void>((r) => setTimeout(r, 300))
    );
    renderDialog({ recordingsToCapture: 10, continuousRecording: true });

    await advance(countdownMs + 10 * dataWindow.duration + 2000);

    expect(addActionRecording).toHaveBeenCalledTimes(10);
    const windows = recordingStarted.mock.calls.map(([w]) => w);
    expect(windows).toHaveLength(10);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i].start).toBe(windows[i - 1].end);
    }
    const xs = addActionRecording.mock.calls.flatMap(
      ([, recording]) => recording.data.x
    );
    expect(xs).toEqual(xs.map((_, i) => xs[0] + i));
  });

  it("doesn't record again if stopped while a recording saves", async () => {
    const save = deferred();
    addActionRecording.mockImplementation(() => save.promise);
    renderDialog({ recordingsToCapture: 10, continuousRecording: true });

    await advance(countdownMs + dataWindow.duration + 10);
    expect(addActionRecording).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    save.resolve();
    await advance(countdownMs + 5 * dataWindow.duration);

    expect(addActionRecording).toHaveBeenCalledTimes(1);
    expect(recordingStarted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("finishes once if closed during the recording complete pause", async () => {
    renderDialog({ recordingsToCapture: 1, continuousRecording: false });
    await advance(countdownMs + dataWindow.duration + 10);
    expect(addActionRecording).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await advance(1000);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
