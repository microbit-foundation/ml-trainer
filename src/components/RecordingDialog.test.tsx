/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { SharedUIProvider, ToastProvider, toastQueue } from "@microbit/ui";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import messages from "../messages/ui.en.json";
import { currentDataWindow } from "../project-utils";
import {
  InsufficientDataError,
  RecordingSessionDeps,
  RecordingSessionOptions,
  RecordingSessionState,
  runRecordingSession,
} from "../recording-session";
import RecordingDialog, {
  RecordingCompleteDetail,
  RecordingDialogProps,
} from "./RecordingDialog";

interface Mocks {
  state: Record<string, unknown>;
}

const mocks = vi.hoisted((): Mocks => ({ state: {} }));

vi.mock("../store", () => ({
  useStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector(mocks.state),
}));

vi.mock("../buffered-data-hooks", () => ({ useBufferedData: () => ({}) }));

vi.mock("../recording-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../recording-session")>()),
  runRecordingSession: vi.fn(),
}));

/**
 * The session the dialog started, driven by the test. Like the real one, it
 * rejects with the abort reason when aborted.
 */
interface FakeSession {
  options: RecordingSessionOptions;
  signal: AbortSignal;
  setState(state: RecordingSessionState): void;
  capture(): void;
  complete(): void;
  fail(error: Error): void;
}

const Providers = ({ children }: { children: ReactNode }) => (
  <IntlProvider locale="en" messages={messages}>
    <SharedUIProvider>
      {children}
      <ToastProvider />
    </SharedUIProvider>
  </IntlProvider>
);

const dialog = () => within(screen.getByRole("dialog"));

/**
 * Settle the session and let the dialog's promise callbacks run.
 */
const settle = (settleSession: () => void) =>
  act(async () => {
    settleSession();
    await new Promise((resolve) => setTimeout(resolve));
  });
const recording = { start: 0, end: currentDataWindow.duration };

describe("RecordingDialog", () => {
  let sessions: FakeSession[];
  let addActionRecording: Mock<
    (actionId: string, recording: { id: string }) => Promise<void>
  >;
  let onClose: Mock<() => void>;
  let onRecordingComplete: Mock<(detail: RecordingCompleteDetail) => void>;

  beforeEach(() => {
    sessions = [];
    addActionRecording = vi.fn(() => Promise.resolve());
    onClose = vi.fn();
    onRecordingComplete = vi.fn();
    mocks.state = {
      dataWindow: currentDataWindow,
      recordingStarted: vi.fn(),
      recordingDiscarded: vi.fn(),
      addActionRecording,
    };
    vi.mocked(runRecordingSession).mockImplementation(
      (
        options: RecordingSessionOptions,
        deps: RecordingSessionDeps,
        signal: AbortSignal
      ) =>
        new Promise<void>((resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(signal.reason as Error)
          );
          sessions.push({
            options,
            signal,
            setState: (state) => act(() => deps.onState(state)),
            capture: () => act(() => void deps.save({ x: [], y: [], z: [] })),
            complete: resolve,
            fail: reject,
          });
        })
    );
  });

  afterEach(() => {
    act(() => toastQueue.clear());
    vi.useRealTimers();
  });

  const renderDialog = (props: Partial<RecordingDialogProps> = {}) => {
    const allProps: RecordingDialogProps = {
      isOpen: true,
      onClose,
      actionName: "Wave",
      actionId: "action-1",
      onRecordingComplete,
      recordingOptions: { recordingsToCapture: 10, continuousRecording: true },
      ...props,
    };
    const result = render(<RecordingDialog {...allProps} />, {
      wrapper: Providers,
    });
    return {
      ...result,
      rerender: (changes: Partial<RecordingDialogProps>) =>
        result.rerender(<RecordingDialog {...allProps} {...changes} />),
    };
  };

  it("shows the countdown, then which recording is in progress", () => {
    renderDialog();
    const [session] = sessions;
    expect(session.options).toEqual({
      recordingsToCapture: 10,
      continuous: true,
    });

    session.setState({ type: "countdown", recording: 0, stage: 1 });
    expect(dialog().getByRole("timer").textContent).toBe("3");

    session.setState({ type: "recording", recording: 3, window: recording });
    expect(dialog().getByRole("timer").textContent).toBe("Recording");
    expect(
      dialog().getByRole("heading", {
        name: 'Record 4 of 10 for action "Wave"',
      })
    ).toBeDefined();
  });

  it("stops the session on stop, reporting the recordings made once", async () => {
    const user = userEvent.setup();
    renderDialog();
    const [session] = sessions;
    session.setState({ type: "recording", recording: 0, window: recording });
    session.capture();
    session.capture();

    // Pressed twice before the parent closes the dialog.
    await user.dblClick(
      dialog().getByRole("button", { name: "Stop recording" })
    );

    expect(session.signal.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRecordingComplete).toHaveBeenCalledOnce();
    expect(onRecordingComplete).toHaveBeenCalledWith({
      recordingCount: 2,
      mostRecentRecordingId: addActionRecording.mock.calls[1][1].id,
    });
  });

  it("closes after a pause once the session completes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderDialog({
      recordingOptions: { recordingsToCapture: 1, continuousRecording: false },
    });
    const [session] = sessions;
    session.capture();
    session.setState({ type: "done" });
    expect(dialog().getByRole("timer").textContent).toBe("Done");
    expect(
      dialog().getByRole<HTMLButtonElement>("button", {
        name: "Cancel recording",
      }).disabled
    ).toBe(true);

    await act(async () => {
      session.complete();
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRecordingComplete).toHaveBeenCalledWith(
      expect.objectContaining({ recordingCount: 1 })
    );
  });

  it("closes once if closed during the pause after completing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup();
    renderDialog();
    const [session] = sessions;
    session.setState({ type: "done" });
    await settle(session.complete);

    await user.click(dialog().getByRole("button", { name: "Close" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows an error and closes if a recording has too few samples", async () => {
    renderDialog();
    const [session] = sessions;
    await settle(() => session.fail(new InsufficientDataError()));

    expect(
      screen.getByText("micro:bit disconnected during recording")
    ).toBeDefined();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the session going when props change", () => {
    const { rerender } = renderDialog();
    rerender({ onClose: vi.fn(), onRecordingComplete: vi.fn() });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].signal.aborted).toBe(false);
  });

  it("aborts the session when the dialog is closed elsewhere", () => {
    const { rerender } = renderDialog();
    rerender({ isOpen: false });

    expect(sessions[0].signal.aborted).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});
