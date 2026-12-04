/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import {
  Button,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalFooter,
  ModalHeader,
  ProgressBar,
  Text,
  token,
  useToast,
  VStack,
} from "@microbit/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import { v4 as uuid } from "uuid";
import { TimedXYZ } from "../buffered-data";
import { useBufferedData } from "../buffered-data-hooks";
import { XYZData } from "../model";
import { useStore } from "../store";

interface CountdownStage {
  value: string | number;
  duration: number;
  fontSize?: string;
}

export interface RecordingOptions {
  recordingsToCapture: number;
  continuousRecording: boolean;
}

export interface RecordingCompleteDetail {
  mostRecentRecordingId: string | undefined;
  recordingCount: number;
}

export interface RecordingDialogProps {
  isOpen: boolean;
  onClose: () => void;
  actionName: string;
  actionId: string;
  onRecordingComplete: (detail: RecordingCompleteDetail) => void;
  recordingOptions: RecordingOptions;
}

enum RecordingStatus {
  None,
  Recording,
  Countdown,
  Done,
}

const RecordingDialog = ({
  isOpen,
  actionName,
  onClose,
  actionId,
  onRecordingComplete,
  recordingOptions,
}: RecordingDialogProps) => {
  const intl = useIntl();
  const toast = useToast();
  const recordingCountRef = useRef(0);
  const mostRecentRecordingIdRef = useRef<string | undefined>(undefined);
  /**
   * Bumped when the dialog finishes, so callbacks from a recording that
   * outlive it, such as a save still in progress when the user stops, don't
   * carry on recording.
   */
  const sessionRef = useRef(0);
  const recordingStopped = useStore((s) => s.recordingStopped);
  const addActionRecording = useStore((s) => s.addActionRecording);
  const recordingDataSource = useRecordingDataSource();
  const [recordingStatus, setRecordingStatus] = useState<RecordingStatus>(
    RecordingStatus.None
  );
  const countdownStages: CountdownStage[] = useMemo(
    () => [
      // Empty string state added to countdown because aria-live role region
      // reads dynamic changes to region and not the initial contents.
      { value: "", duration: 1, fontSize: "8xl" },
      { value: 3, duration: 500, fontSize: "8xl" },
      { value: 2, duration: 500, fontSize: "8xl" },
      { value: 1, duration: 500, fontSize: "8xl" },
      {
        value: intl.formatMessage({ id: "go-action" }),
        duration: 1000,
        fontSize: "6xl",
      },
    ],
    [intl]
  );
  const [countdownStageIndex, setCountdownStageIndex] = useState<number>(0);
  const { continuousRecording, recordingsToCapture } = recordingOptions;
  const [recordingsRemaining, setRecordingsRemaining] = useState<
    number | undefined
  >(recordingsToCapture);
  // Read by recording callbacks, which outlive the render that made them.
  const recordingsRemainingRef = useRef<number | undefined>(
    recordingsToCapture
  );
  const updateRecordingsRemaining = useCallback(
    (update: (prev: number | undefined) => number | undefined) => {
      recordingsRemainingRef.current = update(recordingsRemainingRef.current);
      setRecordingsRemaining(recordingsRemainingRef.current);
    },
    []
  );
  const decrementRecordingsRemaining = useCallback(() => {
    updateRecordingsRemaining((prev) =>
      prev === undefined ? undefined : prev === 0 ? 0 : prev - 1
    );
  }, [updateRecordingsRemaining]);

  const [progress, setProgress] = useState(0);
  const doneTimeout = useRef<NodeJS.Timeout>(undefined);

  const handleCleanup = useCallback(() => {
    const recordingCount = recordingCountRef.current;
    const mostRecentRecordingId = mostRecentRecordingIdRef.current;

    sessionRef.current++;
    clearTimeout(doneTimeout.current);
    recordingCountRef.current = 0;
    mostRecentRecordingIdRef.current = undefined;
    recordingStopped();
    setRecordingStatus(RecordingStatus.None);
    setCountdownStageIndex(0);
    setProgress(0);
    onClose();
    updateRecordingsRemaining(() => undefined);

    if (recordingCount > 0) {
      onRecordingComplete({ mostRecentRecordingId, recordingCount });
    }
  }, [
    onClose,
    onRecordingComplete,
    recordingStopped,
    updateRecordingsRemaining,
  ]);

  const handleOnClose = useCallback(() => {
    recordingDataSource.cancelRecording();
    handleCleanup();
  }, [handleCleanup, recordingDataSource]);

  const startRecording = useCallback(() => {
    decrementRecordingsRemaining();
    recordingStopped();
    setRecordingStatus(RecordingStatus.Countdown);
    setCountdownStageIndex(0);
    setProgress(0);
  }, [decrementRecordingsRemaining, recordingStopped]);

  useEffect(() => {
    if (isOpen) {
      updateRecordingsRemaining(() => recordingsToCapture);
      // When dialog is opened, restart countdown
      startRecording();
    }
  }, [isOpen, recordingsToCapture, startRecording, updateRecordingsRemaining]);

  const startRecordingInternal = useCallback(() => {
    const session = sessionRef.current;
    // Continuous recordings chain directly from one to the next, each
    // starting at the previous one's end so they cover an unbroken span
    // however long saving takes.
    const record = (startTime?: number) =>
      recordingDataSource.startRecording({
        startTime,
        async onDone(data, endTime) {
          const recordingId = uuid();
          mostRecentRecordingIdRef.current = recordingId;
          recordingCountRef.current++;
          // The recording is kept even if the user stops while it saves.
          await addActionRecording(actionId, {
            id: recordingId,
            data,
            createdAt: Date.now(),
          });
          if (session !== sessionRef.current) {
            return;
          }
          if (recordingsRemainingRef.current) {
            if (continuousRecording) {
              decrementRecordingsRemaining();
              setProgress(0);
              record(endTime);
            } else {
              startRecording();
            }
          } else {
            decrementRecordingsRemaining();
            setRecordingStatus(RecordingStatus.Done);
            // Trigger recordingStopped before timeout for live graph overlay.
            // We also do this in handleCleanup and is required there for
            // the error and close dialog cases.
            recordingStopped();
            doneTimeout.current = setTimeout(() => {
              handleCleanup();
            }, 1000);
          }
        },
        onError() {
          handleCleanup();
          toast({
            title: intl.formatMessage({
              id: "disconnected-during-recording",
            }),
            status: "error",
          });
        },
        onProgress: setProgress,
      });
    record();
  }, [
    addActionRecording,
    continuousRecording,
    decrementRecordingsRemaining,
    actionId,
    handleCleanup,
    intl,
    recordingDataSource,
    recordingStopped,
    startRecording,
    toast,
  ]);

  useEffect(() => {
    if (recordingStatus !== RecordingStatus.Countdown) {
      return;
    }
    const config = countdownStages[countdownStageIndex];
    const countdownTimeout = setTimeout(() => {
      if (countdownStageIndex < countdownStages.length - 1) {
        setCountdownStageIndex(countdownStageIndex + 1);
      } else {
        setRecordingStatus(RecordingStatus.Recording);
        startRecordingInternal();
      }
    }, config.duration);
    return () => clearTimeout(countdownTimeout);
  }, [
    countdownStageIndex,
    countdownStages,
    recordingStatus,
    startRecordingInternal,
  ]);

  const currentSampleNumber = useMemo(() => {
    // Show the correct current sample number without having
    // the initial figures change just after the dialog opens.
    if (recordingsRemaining === undefined) {
      return 1;
    }
    return recordingsToCapture - recordingsRemaining;
  }, [recordingsRemaining, recordingsToCapture]);

  const recordingText = useMemo(() => {
    if (recordingStatus === RecordingStatus.Recording) {
      return intl.formatMessage({ id: "recording" });
    } else if (recordingStatus === RecordingStatus.Countdown) {
      return countdownStages[countdownStageIndex].value;
    } else if (recordingStatus === RecordingStatus.Done) {
      return intl.formatMessage({ id: "recording-complete" });
    }
    return "";
  }, [countdownStageIndex, countdownStages, intl, recordingStatus]);

  return (
    <Modal
      isDismissable={false}
      motionless
      isOpen={isOpen}
      onClose={handleOnClose}
      size={{ base: "full", md: "lg" }}
      isCentered
    >
      <ModalHeader css={{ pb: 0 }}>
        {recordingsToCapture > 1 ? (
          <FormattedMessage
            id="recording-data-for-numbered"
            values={{
              action: actionName,
              sample: currentSampleNumber,
              numSamples: recordingsToCapture,
            }}
          />
        ) : (
          <FormattedMessage
            id="recording-data-for"
            values={{ action: actionName }}
          />
        )}
      </ModalHeader>
      <ModalCloseButton />
      <ModalBody css={{ py: 8 }}>
        <VStack justifyContent="center" gap={5}>
          <VStack h="20" alignItems="center" justifyContent="center">
            <Text
              textAlign="center"
              fontWeight="bold"
              color="brand.500"
              role="timer"
              aria-live="assertive"
              // The size steps through countdown-stage values, so it can't be
              // statically extracted — resolve the token at runtime instead.
              style={{
                fontSize: token(
                  `fontSizes.${
                    (recordingStatus === RecordingStatus.Countdown
                      ? countdownStages[countdownStageIndex].fontSize
                      : undefined) ?? "5xl"
                  }` as Parameters<typeof token>[0]
                ),
              }}
            >
              {recordingText}
            </Text>
          </VStack>
          <ProgressBar
            value={progress}
            aria-label={intl.formatMessage({ id: "recording" })}
            css={{
              alignSelf: "center",
              width: "280px",
              height: "24px",
              borderRadius: "xl",
            }}
            barCss={{ bg: "red.500" }}
          />
        </VStack>
      </ModalBody>
      <ModalFooter css={{ justifyContent: "center", pb: 7, pt: 2 }}>
        <Button
          variant="outline"
          tone="red"
          css={{
            width: "fit-content",
            opacity: recordingStatus === RecordingStatus.Done ? 0.5 : 1,
          }}
          onPress={handleOnClose}
          isDisabled={recordingStatus === RecordingStatus.Done}
        >
          <FormattedMessage
            id={
              recordingsToCapture > 1
                ? "stop-recording-action"
                : "cancel-recording-action"
            }
          />
        </Button>
      </ModalFooter>
    </Modal>
  );
};

interface RecordingConfig {
  /**
   * When to record from, as a sample timestamp. Defaults to now.
   */
  startTime?: number;
  onDone: (data: XYZData, endTime: number) => void;
  onError: () => void;
  onProgress: (percentage: number) => void;
}

interface InProgressRecording extends RecordingConfig {
  startTime: number;
}

interface RecordingDataSource {
  startRecording(config: RecordingConfig): void;
  cancelRecording(): void;
}

const useRecordingDataSource = (): RecordingDataSource => {
  const ref = useRef<InProgressRecording | undefined>(undefined);
  const dataWindow = useStore((s) => s.dataWindow);
  const recordingStarted = useStore((s) => s.recordingStarted);
  const bufferedData = useBufferedData();
  useEffect(() => {
    const listener = (sample: TimedXYZ) => {
      if (ref.current) {
        const percentage =
          ((sample.timestamp - ref.current.startTime) / dataWindow.duration) *
          100;
        ref.current.onProgress(percentage);
      }
    };
    bufferedData.addListener(listener);
    return () => {
      bufferedData.removeListener(listener);
    };
  }, [bufferedData, dataWindow.duration]);

  return useMemo(
    () => ({
      timeout: undefined as ReturnType<typeof setTimeout> | undefined,

      startRecording(options: RecordingConfig) {
        const startTime = options.startTime ?? performance.now();
        const endTime = startTime + dataWindow.duration;
        // The window is fixed, so it doesn't matter if this fires late, or
        // straight away for a window that's already passed: its samples are
        // still buffered.
        this.timeout = setTimeout(() => {
          if (ref.current) {
            const data = bufferedData.getSamples(startTime, endTime);
            const sampleCount = data.x.length;
            if (sampleCount < dataWindow.minSamples) {
              ref.current.onError();
              ref.current = undefined;
            } else {
              ref.current.onProgress(100);
              ref.current.onDone(data, endTime);
              ref.current = undefined;
            }
          }
        }, Math.max(0, endTime - performance.now()));

        ref.current = { ...options, startTime };
        // Published so the live graph can mark exactly the samples captured.
        recordingStarted({ start: startTime, end: endTime });
      },
      cancelRecording() {
        clearTimeout(this.timeout);
        ref.current = undefined;
      },
    }),
    [bufferedData, dataWindow.duration, dataWindow.minSamples, recordingStarted]
  );
};

export default RecordingDialog;
