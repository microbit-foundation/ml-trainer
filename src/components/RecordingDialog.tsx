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
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import { v4 as uuid } from "uuid";
import { useBufferedData } from "../buffered-data-hooks";
import {
  InsufficientDataError,
  RecordingSessionState,
  runRecordingSession,
  sleep,
} from "../recording-session";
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
  const dataWindow = useStore((s) => s.dataWindow);
  const recordingStarted = useStore((s) => s.recordingStarted);
  const recordingDiscarded = useStore((s) => s.recordingDiscarded);
  const addActionRecording = useStore((s) => s.addActionRecording);
  const bufferedData = useBufferedData();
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
  const { recordingsToCapture } = recordingOptions;
  const [state, setState] = useState<RecordingSessionState | undefined>();
  const [progress, setProgress] = useState(0);
  const stopRef = useRef<() => void>(undefined);
  const stop = () => stopRef.current?.();

  // Effect events read the latest props, so the session effect below only
  // depends on the dialog opening and closing.
  const runSession = useEffectEvent(
    (signal: AbortSignal, recordingIds: string[]) =>
      runRecordingSession(
        {
          recordingsToCapture,
          continuous: recordingOptions.continuousRecording,
        },
        {
          buffer: bufferedData,
          dataWindow,
          countdownDurations: countdownStages.map((s) => s.duration),
          save(data) {
            const id = uuid();
            recordingIds.push(id);
            return addActionRecording(actionId, {
              id,
              data,
              createdAt: Date.now(),
            });
          },
          onState: setState,
          onProgress: setProgress,
          recordingStarted,
          recordingDiscarded,
        },
        signal
      )
  );
  const finishSession = useEffectEvent((recordingIds: string[]) => {
    onClose();
    if (recordingIds.length > 0) {
      onRecordingComplete({
        mostRecentRecordingId: recordingIds[recordingIds.length - 1],
        recordingCount: recordingIds.length,
      });
    }
  });
  const showDisconnectedError = useEffectEvent(() =>
    toast({
      title: intl.formatMessage({ id: "disconnected-during-recording" }),
      status: "error",
    })
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const controller = new AbortController();
    const recordingIds: string[] = [];
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        finishSession(recordingIds);
      }
    };
    // Recordings already captured still save after this.
    stopRef.current = () => {
      controller.abort();
      finish();
    };
    runSession(controller.signal, recordingIds)
      // Show "recording complete" briefly before closing.
      .then(() => sleep(1000, controller.signal))
      .then(finish, (error: unknown) => {
        if (error instanceof InsufficientDataError) {
          showDisconnectedError();
          finish();
        }
        // Otherwise aborted, by stop() or by the dialog closing.
      });
    return () => {
      controller.abort();
      setState(undefined);
      setProgress(0);
    };
  }, [isOpen]);

  const isDone = state?.type === "done";
  const currentSampleNumber =
    state === undefined
      ? 1
      : state.type === "done"
      ? recordingsToCapture
      : state.recording + 1;

  const recordingText =
    state?.type === "recording"
      ? intl.formatMessage({ id: "recording" })
      : state?.type === "countdown"
      ? countdownStages[state.stage].value
      : state?.type === "done"
      ? intl.formatMessage({ id: "recording-complete" })
      : "";

  return (
    <Modal
      isDismissable={false}
      motionless
      isOpen={isOpen}
      onClose={stop}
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
                    (state?.type === "countdown"
                      ? countdownStages[state.stage].fontSize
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
            opacity: isDone ? 0.5 : 1,
          }}
          onPress={stop}
          isDisabled={isDone}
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

export default RecordingDialog;
