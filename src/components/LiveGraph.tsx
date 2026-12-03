/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { useElementSize } from "../hooks/use-element-size";
import { Box } from "@microbit/ui";
import { AccelerometerData } from "@microbit/microbit-connection";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { css } from "styled-system/css";
import { useAccelerometerListener } from "../hooks/use-accelerometer-listener";
import { useDataConnected } from "../data-connection-flow";
import { useGraphColors } from "../hooks/use-graph-colors";
import { maxAccelerationScaleForGraphs } from "../mlConfig";
import { useSettings, useStore } from "../store";
import { useGraphLineStyles } from "../hooks/use-graph-line-styles";

export const smoothenDataPoint = (curr: number, next: number) => {
  // TODO: Factor out so that recording graph can do the same
  // Remove dividing by 1000 operation once it gets moved to connection lib
  return (next / 1000) * 0.25 + curr * 0.75;
};

const initialBufferCapacity = 1024;
const maxBufferCapacity = 16384;
const millisPerPixel = 7;
const gridMillisPerLine = 3000;
const gridStroke = "rgba(48,48,48,0.20)";
const gridLineWidth = 2;
const gridVerticalSections = 2;
const recordingFill = "rgba(0, 0, 255, 0.03)";
const recordingStroke = "rgba(64, 64, 255, 0.27)";
const recordingLineWidth = 2;
const labelAreaWidth = 38;
const labelMinSpacing = 24;
const labelArrowHeight = 16;
const labelTextHeight = 24;
/**
 * Slack for redraws landing later than scheduled (waiting for a frame, timer
 * lateness). Content is drawn this far beyond what a redraw interval needs.
 */
const redrawMarginMs = 25;
/**
 * The scroll animation's coordinates grow with time; re-base them well before
 * float precision in the compositor matters.
 */
const rebaseAfterMs = 10 * 60 * 1000;
const scrollAnimationMs = 60 * 60 * 1000;

/**
 * Experimental tuning, from the URL and remembered in local storage as in-app
 * navigation drops the query string.
 *
 * graphRedrawMs: how often the canvas is redrawn. 0 redraws every frame with
 * no compositor scrolling (the previous behaviour).
 *
 * graphLag: "delay" shows the graph redrawMs + margin behind real time so new
 * data is drawn before it scrolls into view; "tail" shows real time and
 * extends the newest value flat to the edge until the next redraw.
 */
const tuning = (() => {
  const read = (name: string, fallback: string) => {
    const fromUrl = new URLSearchParams(window.location.search).get(name);
    try {
      if (fromUrl !== null) localStorage.setItem(name, fromUrl);
      return localStorage.getItem(name) ?? fallback;
    } catch {
      return fromUrl ?? fallback;
    }
  };
  const redrawMs = Math.max(0, Number(read("graphRedrawMs", "50")) || 0);
  const lag = read("graphLag", "delay") === "tail" ? "tail" : "delay";
  const delayMs =
    redrawMs > 0 && lag === "delay" ? redrawMs + redrawMarginMs : 0;
  // How far past the newest data the canvas extends with a flat tail.
  const leadMs = redrawMs > 0 ? redrawMs + redrawMarginMs - delayMs : 0;
  return { redrawMs, lag, delayMs, leadMs };
})();

interface RecordingRegion {
  start: number;
  end: number | null;
}

interface RingBuffer {
  capacity: number;
  timestamps: Float64Array;
  valuesX: Float64Array;
  valuesY: Float64Array;
  valuesZ: Float64Array;
  head: number;
  count: number;
  /**
   * Total points ever appended. Gives each point a stable sequence number
   * (total - count + i) that, unlike its index, doesn't shift on eviction.
   */
  total: number;
}

function createRingBuffer(capacity = initialBufferCapacity): RingBuffer {
  return {
    capacity,
    timestamps: new Float64Array(capacity),
    valuesX: new Float64Array(capacity),
    valuesY: new Float64Array(capacity),
    valuesZ: new Float64Array(capacity),
    head: 0,
    count: 0,
    total: 0,
  };
}

function appendToBuffer(
  buf: RingBuffer,
  t: number,
  x: number,
  y: number,
  z: number
) {
  buf.timestamps[buf.head] = t;
  buf.valuesX[buf.head] = x;
  buf.valuesY[buf.head] = y;
  buf.valuesZ[buf.head] = z;
  buf.head = (buf.head + 1) % buf.capacity;
  if (buf.count < buf.capacity) buf.count++;
  buf.total++;
}

/** Read the i-th point (0 = oldest). */
function bufferIndex(buf: RingBuffer, i: number): number {
  return (buf.head - buf.count + i + buf.capacity) % buf.capacity;
}

/**
 * Double the capacity, keeping all points. The points needed to fill the
 * graph depend on both its width and the sample rate, so grow on demand.
 */
function growBuffer(buf: RingBuffer) {
  const grown = createRingBuffer(buf.capacity * 2);
  for (let i = 0; i < buf.count; i++) {
    const idx = bufferIndex(buf, i);
    grown.timestamps[i] = buf.timestamps[idx];
    grown.valuesX[i] = buf.valuesX[idx];
    grown.valuesY[i] = buf.valuesY[idx];
    grown.valuesZ[i] = buf.valuesZ[idx];
  }
  grown.head = buf.count;
  grown.count = buf.count;
  grown.total = buf.total;
  Object.assign(buf, grown);
}

function axisValues(buf: RingBuffer): Float64Array[] {
  return [buf.valuesX, buf.valuesY, buf.valuesZ];
}

/** Value at time t, interpolated as the line is drawn. */
function valueAt(buf: RingBuffer, values: Float64Array, t: number): number {
  let i = buf.count - 1;
  while (i > 0 && buf.timestamps[bufferIndex(buf, i)] > t) i--;
  const a = bufferIndex(buf, i);
  if (i === buf.count - 1 || buf.timestamps[a] > t) return values[a];
  const b = bufferIndex(buf, i + 1);
  const f = (t - buf.timestamps[a]) / (buf.timestamps[b] - buf.timestamps[a]);
  return values[a] + (values[b] - values[a]) * f;
}

function valueToY(value: number, height: number): number {
  const range = maxAccelerationScaleForGraphs * 2;
  return height * (1 - (value + maxAccelerationScaleForGraphs) / range);
}

function timeToX(t: number, now: number, width: number): number {
  return width - (now - t) / millisPerPixel;
}

interface LabelEntry {
  axis: number;
  y: number;
  adjustedY: number;
}

function fixOverlappingLabels(labels: LabelEntry[]): void {
  labels.sort((a, b) => a.y - b.y);

  // Start with unadjusted positions.
  for (const l of labels) l.adjustedY = l.y;

  const d01 = labels[1].adjustedY - labels[0].adjustedY;
  const d12 = labels[2].adjustedY - labels[1].adjustedY;
  const d02 = labels[2].adjustedY - labels[0].adjustedY;

  if (d02 < labelMinSpacing * 2) {
    // All three too close — spread evenly around midpoint.
    const mid = labels[0].adjustedY + d02 / 2;
    labels[0].adjustedY = mid - labelMinSpacing;
    labels[1].adjustedY = mid;
    labels[2].adjustedY = mid + labelMinSpacing;
  } else if (d01 < labelMinSpacing) {
    const mid = labels[0].adjustedY + d01 / 2;
    labels[0].adjustedY = mid - labelMinSpacing / 2;
    labels[1].adjustedY = mid + labelMinSpacing / 2;
  } else if (d12 < labelMinSpacing) {
    const mid = labels[1].adjustedY + d12 / 2;
    labels[1].adjustedY = mid - labelMinSpacing / 2;
    labels[2].adjustedY = mid + labelMinSpacing / 2;
  }
}

interface LabelElements {
  arrow: HTMLDivElement;
  text: HTMLDivElement;
}

/**
 * Move the DOM labels to the values at time t. Transforms only, so this
 * doesn't repaint anything.
 */
function positionLabels(
  labels: LabelElements[],
  buf: RingBuffer,
  height: number,
  t: number
) {
  if (buf.count === 0) return;
  const entries: LabelEntry[] = axisValues(buf).map((values, axis) => {
    const y = valueToY(valueAt(buf, values, t), height);
    return { axis, y, adjustedY: y };
  });
  fixOverlappingLabels(entries);
  for (const e of entries) {
    const { arrow, text } = labels[e.axis];
    // Arrow points at the actual line position, text avoids overlap.
    arrow.style.transform = `translateY(${e.y - labelArrowHeight / 2}px)`;
    text.style.transform = `translateY(${e.adjustedY - labelTextHeight / 2}px)`;
  }
}

interface AxisConfig {
  values: Float64Array;
  color: string;
  lineWidth: number;
  lineDash: number[] | undefined;
  dashOffset: number;
}

function render(
  ctx: CanvasRenderingContext2D,
  buf: RingBuffer,
  width: number,
  height: number,
  now: number,
  regions: RecordingRegion[],
  axes: AxisConfig[],
  prevAnchorSeq: number
): number {
  ctx.clearRect(0, 0, width, height);

  const graphWidth = width;
  const oldestVisibleTime = now - graphWidth * millisPerPixel;

  // Find the point the line starts from: the last one before the left edge,
  // so the first segment crosses the edge and the clip trims it.
  // Search back from the newest point as the buffer may hold far more than
  // is visible. If nothing is visible there's nothing to draw.
  let anchor = buf.count;
  if (
    buf.count > 0 &&
    buf.timestamps[bufferIndex(buf, buf.count - 1)] >= oldestVisibleTime
  ) {
    anchor = buf.count - 1;
    while (
      anchor > 0 &&
      buf.timestamps[bufferIndex(buf, anchor)] >= oldestVisibleTime
    ) {
      anchor--;
    }
  }

  // Accumulate dash offsets for segments before the anchor that have
  // scrolled off since the previous frame. This keeps the dash pattern fixed
  // to the line rather than to its start. Points are tracked by sequence
  // number, not index, because indices shift down by one for every point
  // evicted once the buffer is full.
  const seqOffset = buf.total - buf.count;
  const anchorSeq = seqOffset + anchor;
  if (prevAnchorSeq >= 0 && anchorSeq > prevAnchorSeq) {
    // If the previous anchor has already been evicted (very long frame gap)
    // count from the oldest point we still have.
    const from = Math.max(0, prevAnchorSeq - seqOffset);
    const to = Math.min(anchor, buf.count - 1);
    for (let i = from; i < to; i++) {
      const idxA = bufferIndex(buf, i);
      const idxB = bufferIndex(buf, i + 1);
      const dx = (buf.timestamps[idxB] - buf.timestamps[idxA]) / millisPerPixel;
      for (const axis of axes) {
        if (!axis.lineDash) continue;
        const dy =
          valueToY(axis.values[idxB], height) -
          valueToY(axis.values[idxA], height);
        const segLen = Math.sqrt(dx * dx + dy * dy);
        const totalDash = axis.lineDash.reduce((a, b) => a + b, 0);
        axis.dashOffset = (axis.dashOffset + segLen) % totalDash;
      }
    }
  }

  // Grid: vertical time lines.
  ctx.strokeStyle = gridStroke;
  ctx.lineWidth = gridLineWidth;
  ctx.beginPath();
  for (
    let t = now - (now % gridMillisPerLine);
    t >= oldestVisibleTime;
    t -= gridMillisPerLine
  ) {
    const x = timeToX(t, now, graphWidth);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();

  // Grid: horizontal section dividers.
  ctx.beginPath();
  for (let v = 1; v < gridVerticalSections; v++) {
    const y = Math.round((v * height) / gridVerticalSections) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(graphWidth, y);
  }
  ctx.stroke();

  // Recording regions.
  for (const region of regions) {
    const startX = timeToX(region.start, now, graphWidth);
    const endX =
      region.end !== null ? timeToX(region.end, now, graphWidth) : graphWidth;
    if (endX < 0 || startX > graphWidth) continue;

    const clampedStart = Math.max(0, startX);
    const clampedEnd = Math.min(graphWidth, endX);

    // Fill.
    ctx.fillStyle = recordingFill;
    ctx.fillRect(clampedStart, 0, clampedEnd - clampedStart, height);

    // Boundary lines.
    ctx.strokeStyle = recordingStroke;
    ctx.lineWidth = recordingLineWidth;
    ctx.beginPath();
    if (startX >= 0 && startX <= graphWidth) {
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, height);
    }
    if (region.end !== null && endX >= 0 && endX <= graphWidth) {
      ctx.moveTo(endX, 0);
      ctx.lineTo(endX, height);
    }
    ctx.stroke();
  }

  // Data lines — clip to graph area.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, graphWidth, height);
  ctx.clip();
  for (const axis of axes) {
    if (buf.count < 2) continue;

    ctx.strokeStyle = axis.color;
    ctx.lineWidth = axis.lineWidth;
    ctx.setLineDash(axis.lineDash ?? []);
    if (axis.lineDash) {
      ctx.lineDashOffset = axis.dashOffset;
    }

    ctx.beginPath();
    let started = false;
    let lastY = 0;
    for (let i = anchor; i < buf.count; i++) {
      const idx = bufferIndex(buf, i);
      const t = buf.timestamps[idx];
      const x = timeToX(t, now, graphWidth);
      const y = valueToY(axis.values[idx], height);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      lastY = y;
    }
    // Extend to right edge at last known value to avoid stick-then-jump.
    // The dash phase is anchored at the line's start so this doesn't shift it.
    if (started) {
      ctx.lineTo(graphWidth, lastY);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  return anchorSeq;
}

interface LiveGraphProps {
  paused?: boolean;
}

const axisNames = ["x", "y", "z"] as const;

/**
 * Scrolling is a compositor animation of a canvas that's only redrawn every
 * tuning.redrawMs. Chrome's per-frame cost of updating a canvas at all
 * outweighs the drawing itself, so this does far less work than redrawing
 * every frame, and the scroll stays smooth when the main thread is busy.
 *
 * Positions are in "world" pixels, (t - origin) / millisPerPixel. The canvas
 * is placed in world pixels each redraw and the scroller's animation maps
 * world pixels to the view.
 */
const LiveGraph = ({ paused }: LiveGraphProps) => {
  const isConnected = useDataConnected();
  const [{ graphColorScheme, graphLineScheme, graphLineWeight }] =
    useSettings();

  const colors = useGraphColors(graphColorScheme);
  const lineStyles = useGraphLineStyles(graphLineScheme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const arrowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const textRefs = useRef<(HTMLDivElement | null)[]>([]);
  const { width, height } = useElementSize(containerRef) ?? {
    width: 100,
    height: 100,
  };
  const graphWidth = Math.max(0, Math.floor(width) - labelAreaWidth);
  // Wide enough to cover the view until the next redraw.
  const canvasWidth =
    graphWidth +
    Math.ceil((tuning.delayMs + tuning.leadMs) / millisPerPixel) +
    2;

  const lineWidth = graphLineWeight === "default" ? 2 : 3;

  // Timestamps use performance.now(): monotonic, sub-millisecond, and the
  // same clock as requestAnimationFrame and the animation timeline.
  const bufferRef = useRef<RingBuffer>(createRingBuffer());
  const regionsRef = useRef<RecordingRegion[]>([]);

  // Recording region tracking.
  const isRecording = useStore((s) => s.isRecording);
  const wasRecordingRef = useRef(false);
  useEffect(() => {
    const wasRecording = wasRecordingRef.current;
    wasRecordingRef.current = isRecording;
    if (isRecording && !wasRecording) {
      regionsRef.current.push({ start: performance.now(), end: null });
    } else if (!isRecording && wasRecording) {
      const regions = regionsRef.current;
      const open = regions.find((r) => r.end === null);
      if (open) open.end = performance.now();
    }
  }, [isRecording]);

  // Accelerometer data listener — single path for both graph and labels.
  const smoothedRef = useRef({ x: 0, y: 0, z: 0 });
  const accelerometerListener = useCallback((data: AccelerometerData) => {
    const s = smoothedRef.current;
    s.x = smoothenDataPoint(s.x, data.x);
    s.y = smoothenDataPoint(s.y, data.y);
    s.z = smoothenDataPoint(s.z, data.z);
    appendToBuffer(bufferRef.current, performance.now(), s.x, s.y, s.z);
  }, []);
  useAccelerometerListener(accelerometerListener);

  // Kept across restarts (resize, settings, pause) so the dash pattern
  // doesn't jump and a stopped graph is redrawn as it was last shown.
  const dashOffsetsRef = useRef([0, 0, 0]);
  const prevAnchorSeqRef = useRef(-1);
  const frozenAtRef = useRef<number | null>(null);
  const originRef = useRef<number | null>(null);

  // A layout effect so that when stopped, a canvas cleared by a resize is
  // redrawn before it's painted.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const scroller = scrollerRef.current;
    if (!canvas || !scroller) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const labels = axisNames.map((_, i) => ({
      arrow: arrowRefs.current[i]!,
      text: textRefs.current[i]!,
    }));
    const buf = bufferRef.current;
    const axisColors = [colors.x, colors.y, colors.z];
    const axisDashes = [lineStyles.x, lineStyles.y, lineStyles.z];
    const axisConfigs: AxisConfig[] = axisValues(buf).map((values, i) => ({
      values,
      color: axisColors[i],
      lineWidth,
      lineDash: axisDashes[i],
      dashOffset: dashOffsetsRef.current[i],
    }));
    const { redrawMs, delayMs, leadMs } = tuning;
    const running = isConnected && !paused;
    const animated = running && redrawMs > 0;

    const rebase = (now: number) => {
      // Behind now by more than the delay so the animation has started.
      originRef.current = now - delayMs - 1000;
    };
    if (
      originRef.current === null ||
      performance.now() - originRef.current > rebaseAfterMs
    ) {
      rebase(performance.now());
    }

    let animation: Animation | undefined;
    const startScrolling = () => {
      animation?.cancel();
      const distance = scrollAnimationMs / millisPerPixel;
      animation = scroller.animate(
        [
          { transform: `translateX(${graphWidth}px)` },
          { transform: `translateX(${graphWidth - distance}px)` },
        ],
        { duration: scrollAnimationMs, easing: "linear" }
      );
      // At this time the view's right edge shows the origin, world x 0.
      animation.startTime = originRef.current! + delayMs;
    };

    const worldX = (t: number) => (t - originRef.current!) / millisPerPixel;

    /** Redraw the canvas as of time t, covering the view until t + redraw. */
    const draw = (t: number) => {
      if (canvas.width === 0 || canvas.height === 0) return;
      const right = t + leadMs;
      const oldestVisibleTime = right - canvas.width * millisPerPixel;
      if (
        buf.count === buf.capacity &&
        buf.capacity < maxBufferCapacity &&
        buf.timestamps[bufferIndex(buf, 0)] >= oldestVisibleTime
      ) {
        growBuffer(buf);
        axisValues(buf).forEach((v, i) => (axisConfigs[i].values = v));
      }

      // Regions are in time order so expired ones are at the front.
      const regions = regionsRef.current;
      while (
        regions.length > 0 &&
        regions[0].end !== null &&
        regions[0].end < oldestVisibleTime
      ) {
        regions.shift();
      }

      prevAnchorSeqRef.current = render(
        ctx,
        buf,
        canvas.width,
        canvas.height,
        right,
        regions,
        axisConfigs,
        prevAnchorSeqRef.current
      );
      axisConfigs.forEach((a, i) => (dashOffsetsRef.current[i] = a.dashOffset));
      canvas.style.transform = `translateX(${worldX(right) - canvas.width}px)`;
      // Labels only move on redraws; CSS transitions to smooth them cost
      // more main thread time than the redraws themselves. In delay mode aim
      // for the edge's value midway to the next redraw.
      positionLabels(
        labels,
        buf,
        canvas.height,
        delayMs > 0 ? t + redrawMs / 2 - delayMs : t
      );
    };

    const showStatic = (t: number) => {
      scroller.style.transform = `translateX(${
        graphWidth - worldX(t - delayMs)
      }px)`;
      draw(t);
    };

    if (!running) {
      showStatic(frozenAtRef.current ?? performance.now());
      return;
    }

    let frameId = 0;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (animated) {
      scroller.style.transform = "";
      startScrolling();
      const tick = (frameTime: number) => {
        if (frameTime - originRef.current! > rebaseAfterMs) {
          // Same frame as the redraw so the canvas moves with the scroller.
          rebase(frameTime);
          startScrolling();
        }
        draw(frameTime);
        // Aim for the next redraw's frame to land redrawMs after this one.
        const elapsed = performance.now() - frameTime;
        timeoutId = setTimeout(
          () => (frameId = requestAnimationFrame(tick)),
          Math.max(0, redrawMs - elapsed - 8)
        );
      };
      draw(performance.now());
      frameId = requestAnimationFrame(tick);
    } else {
      const tick = (frameTime: number) => {
        frameId = requestAnimationFrame(tick);
        if (frameTime - originRef.current! > rebaseAfterMs) rebase(frameTime);
        showStatic(frameTime);
      };
      frameId = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(timeoutId);
      animation?.cancel();
      frozenAtRef.current = performance.now();
    };
  }, [
    isConnected,
    paused,
    graphWidth,
    canvasWidth,
    height,
    colors,
    lineStyles,
    lineWidth,
  ]);

  return (
    <Box
      ref={containerRef}
      position="relative"
      width="100%"
      height="100%"
      overflow="hidden"
    >
      <div
        className={css({
          position: "absolute",
          top: 0,
          left: 0,
          height: "100%",
          overflow: "hidden",
        })}
        style={{ width: graphWidth }}
      >
        <div
          ref={scrollerRef}
          className={css({
            position: "absolute",
            top: 0,
            left: 0,
            willChange: "transform",
          })}
        >
          <canvas
            ref={canvasRef}
            width={canvasWidth}
            height={Math.floor(height)}
            className={css({ display: "block", willChange: "transform" })}
          />
        </div>
      </div>
      {axisNames.map((name, i) => (
        <Fragment key={name}>
          <div
            ref={(el) => {
              arrowRefs.current[i] = el;
            }}
            aria-hidden
            className={css({
              position: "absolute",
              top: 0,
              width: 0,
              height: 0,
              borderTop: "8px solid transparent",
              borderBottom: "8px solid transparent",
              borderRightWidth: "9px",
              borderRightStyle: "solid",
              willChange: "transform",
            })}
            // Graph colours are computed at runtime.
            style={{
              left: graphWidth,
              borderRightColor: [colors.x, colors.y, colors.z][i],
              visibility: isConnected ? "visible" : "hidden",
            }}
          />
          <div
            ref={(el) => {
              textRefs.current[i] = el;
            }}
            aria-hidden
            className={css({
              position: "absolute",
              top: 0,
              textAlign: "center",
              fontSize: "20px",
              willChange: "transform",
            })}
            style={{
              left: graphWidth + 9,
              width: labelAreaWidth - 9,
              lineHeight: `${labelTextHeight}px`,
              color: [colors.x, colors.y, colors.z][i],
              visibility: isConnected ? "visible" : "hidden",
            }}
          >
            {name}
          </div>
        </Fragment>
      ))}
    </Box>
  );
};

export default LiveGraph;
