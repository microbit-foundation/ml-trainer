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
import RecordingDialog, {
  RecordingCompleteDetail,
  RecordingOptions,
} from "./RecordingDialog";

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
  let addActionRecording: Mock<() => Promise<void>>;
  let onClose: Mock<() => void>;
  let onRecordingComplete: Mock<(detail: RecordingCompleteDetail) => void>;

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
    onRecordingComplete = vi.fn();
    mocks.buffer = buffer;
    mocks.state = {
      dataWindow,
      recordingStarted,
      recordingStopped: vi.fn(),
      addActionRecording,
    };
    setInterval(() => {
      buffer.addSample({ x: 0, y: 0, z: 0 }, performance.now());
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
          onRecordingComplete={onRecordingComplete}
          recordingOptions={options}
        />
      </IntlProvider>
    );

  it("stops recording when stopped, keeping the recordings made", async () => {
    const save = deferred();
    addActionRecording.mockImplementation(() => save.promise);
    renderDialog({ recordingsToCapture: 10, continuousRecording: true });

    await advance(countdownMs + dataWindow.duration + 10);
    expect(addActionRecording).toHaveBeenCalledTimes(1);
    const started = recordingStarted.mock.calls.length;

    fireEvent.click(screen.getByRole("button"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRecordingComplete).toHaveBeenCalledWith(
      expect.objectContaining({ recordingCount: 1 })
    );

    save.resolve();
    await advance(5 * dataWindow.duration);
    expect(addActionRecording).toHaveBeenCalledTimes(1);
    expect(recordingStarted).toHaveBeenCalledTimes(started);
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
