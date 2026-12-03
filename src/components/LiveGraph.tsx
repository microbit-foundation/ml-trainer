/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { useElementSize } from "../hooks/use-element-size";
import { Box } from "@microbit/ui";
import { AccelerometerData } from "@microbit/microbit-connection";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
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
const labelFontSize = "20px";
const labelMinSpacing = 24;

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

function valueToY(value: number, height: number): number {
  const range = maxAccelerationScaleForGraphs * 2;
  return height * (1 - (value + maxAccelerationScaleForGraphs) / range);
}

function timeToX(t: number, now: number, width: number): number {
  return width - (now - t) / millisPerPixel;
}

interface LabelEntry {
  label: string;
  color: string;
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

function drawLabels(
  ctx: CanvasRenderingContext2D,
  buf: RingBuffer,
  width: number,
  height: number,
  colors: { x: string; y: string; z: string },
  fontFamily: string
) {
  if (buf.count === 0) return;

  const latest = bufferIndex(buf, buf.count - 1);
  const labels: LabelEntry[] = [
    {
      label: "x",
      color: colors.x,
      y: valueToY(buf.valuesX[latest], height),
      adjustedY: 0,
    },
    {
      label: "y",
      color: colors.y,
      y: valueToY(buf.valuesY[latest], height),
      adjustedY: 0,
    },
    {
      label: "z",
      color: colors.z,
      y: valueToY(buf.valuesZ[latest], height),
      adjustedY: 0,
    },
  ];
  fixOverlappingLabels(labels);

  const graphWidth = width - labelAreaWidth;
  ctx.font = `${labelFontSize} ${fontFamily}`;
  ctx.textBaseline = "middle";

  const arrowWidth = 9;
  const arrowHeight = 16;
  const arrowX = graphWidth;
  const textCenterX = arrowX + arrowWidth + (width - arrowX - arrowWidth) / 2;
  ctx.textAlign = "center";

  for (const l of labels) {
    // Arrow points at the actual line position (l.y), not the adjusted text position.
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.moveTo(arrowX, l.y);
    ctx.lineTo(arrowX + arrowWidth, l.y - arrowHeight / 2);
    ctx.lineTo(arrowX + arrowWidth, l.y + arrowHeight / 2);
    ctx.closePath();
    ctx.fill();

    // Text uses adjusted position to avoid overlap.
    ctx.fillStyle = l.color;
    ctx.fillText(l.label, textCenterX, l.adjustedY);
  }
}

/**
 * Draws a dashed line by adding each dash to the path as its own short line.
 *
 * When using setLineDash, the dash pattern starts at the line's left end, which
 * moves as points scroll off. render() adds the length of the segments that
 * have scrolled off to the axis's dashOffset, so the dashes stay in the same
 * place on the line. That only works if render() measures the line exactly as
 * the code drawing the dashes does.
 *
 * The canvas's built-in dashing (setLineDash) doesn't always agree. When a
 * line is made of very short segments (around a pixel or less), Safari's
 * dash pattern doesn't follow the line's exact length, so the dashes crawled.
 * Dashing here uses the same measurement as render(), so they always agree.
 */
export class DashedLineDrawer {
  private pattern: number[];
  private index = 0;
  /**
   * Length left in the current pattern entry.
   */
  private remaining: number;
  private x = 0;
  private y = 0;
  /**
   * Whether a dash sub-path is open and can be extended with lineTo.
   */
  private inDash = false;

  constructor(
    private ctx: CanvasRenderingContext2D,
    pattern: number[],
    phase: number
  ) {
    // As with setLineDash, an odd-length pattern is repeated to make it even.
    this.pattern = pattern.length % 2 ? [...pattern, ...pattern] : pattern;
    const total = this.pattern.reduce((a, b) => a + b, 0);
    let p = ((phase % total) + total) % total;
    while (p >= this.pattern[this.index]) {
      p -= this.pattern[this.index];
      this.index = (this.index + 1) % this.pattern.length;
    }
    this.remaining = this.pattern[this.index] - p;
  }

  private get on(): boolean {
    return this.index % 2 === 0;
  }

  moveTo(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.inDash = false;
  }

  lineTo(x: number, y: number) {
    const dx = x - this.x;
    const dy = y - this.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return;
    let t = 0;
    // Finish each pattern entry that ends within this segment.
    while (len - t > this.remaining) {
      t += this.remaining;
      if (this.on) {
        this.extendDash(this.x + (dx * t) / len, this.y + (dy * t) / len);
        this.inDash = false;
      } else {
        this.startDash(this.x + (dx * t) / len, this.y + (dy * t) / len);
      }
      this.index = (this.index + 1) % this.pattern.length;
      this.remaining = this.pattern[this.index];
    }
    // The rest of the segment is within the current entry.
    this.remaining -= len - t;
    if (this.on) {
      if (!this.inDash) {
        this.startDash(this.x + (dx * t) / len, this.y + (dy * t) / len);
      }
      this.extendDash(x, y);
    }
    this.x = x;
    this.y = y;
  }

  private startDash(x: number, y: number) {
    this.ctx.moveTo(x, y);
    this.inDash = true;
  }

  private extendDash(x: number, y: number) {
    if (!this.inDash) {
      this.startDash(this.x, this.y);
    }
    this.ctx.lineTo(x, y);
  }
}

/**
 * Moves the start of the line segment from (ax, ay) to (bx, by) along it
 * so that it begins no further left than minX.
 *
 * After a gap in the data the line's first point can be far off the left
 * edge. Dashing the hidden part every frame would cost time in proportion
 * to the length of the gap. Starting the line here instead, with the dash
 * phase advanced by the length trimmed off, draws the same dashes.
 *
 * Returns the new start and the length trimmed off, which is 0 if the
 * segment already starts at or to the right of minX.
 */
export function trimLineStart(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number
): { x: number; y: number; trimmed: number } {
  if (ax >= minX || bx <= minX) {
    return { x: ax, y: ay, trimmed: 0 };
  }
  const f = (minX - ax) / (bx - ax);
  const dx = bx - ax;
  const dy = by - ay;
  return {
    x: minX,
    y: ay + dy * f,
    trimmed: f * Math.sqrt(dx * dx + dy * dy),
  };
}

function isDashed(lineDash: number[] | undefined): lineDash is number[] {
  return !!lineDash && lineDash.reduce((a, b) => a + b, 0) > 0;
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
  colors: { x: string; y: string; z: string },
  prevAnchorSeq: number,
  fontFamily: string,
  showLabels: boolean
): number {
  // Clear.
  ctx.clearRect(0, 0, width, height);

  // Reserve right side for labels; data draws within graphWidth.
  const graphWidth = width - labelAreaWidth;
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
        if (!isDashed(axis.lineDash)) continue;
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

    if (anchor >= buf.count) continue;

    ctx.beginPath();
    // Start the line just off the left edge, rather than at a point that may
    // be far off it after a gap in the data, so the work done per frame
    // doesn't grow with the gap. Pull back by the line width so the cut end
    // is hidden by the clip.
    const anchorIdx = bufferIndex(buf, anchor);
    let startX = timeToX(buf.timestamps[anchorIdx], now, graphWidth);
    let startY = valueToY(axis.values[anchorIdx], height);
    let phase = axis.dashOffset;
    if (anchor + 1 < buf.count) {
      const nextIdx = bufferIndex(buf, anchor + 1);
      const start = trimLineStart(
        startX,
        startY,
        timeToX(buf.timestamps[nextIdx], now, graphWidth),
        valueToY(axis.values[nextIdx], height),
        -axis.lineWidth
      );
      startX = start.x;
      startY = start.y;
      phase += start.trimmed;
    }
    const pen = isDashed(axis.lineDash)
      ? new DashedLineDrawer(ctx, axis.lineDash, phase)
      : ctx;
    pen.moveTo(startX, startY);
    let lastY = startY;
    for (let i = anchor + 1; i < buf.count; i++) {
      const idx = bufferIndex(buf, i);
      const x = timeToX(buf.timestamps[idx], now, graphWidth);
      const y = valueToY(axis.values[idx], height);
      pen.lineTo(x, y);
      lastY = y;
    }
    // Extend to right edge at last known value to avoid stick-then-jump.
    // The dash phase is anchored at the line's start so this doesn't shift it.
    pen.lineTo(graphWidth, lastY);
    ctx.stroke();
  }
  ctx.restore();

  // Labels in the reserved right area.
  if (showLabels) {
    drawLabels(ctx, buf, width, height, colors, fontFamily);
  }

  return anchorSeq;
}

interface LiveGraphProps {
  paused?: boolean;
}

const LiveGraph = ({ paused }: LiveGraphProps) => {
  const isConnected = useDataConnected();
  const [{ graphColorScheme, graphLineScheme, graphLineWeight }] =
    useSettings();

  const colors = useGraphColors(graphColorScheme);
  const lineStyles = useGraphLineStyles(graphLineScheme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(containerRef) ?? {
    width: 100,
    height: 100,
  };

  const lineWidth = graphLineWeight === "default" ? 2 : 3;

  // Timestamps use performance.now(): monotonic, sub-millisecond, and the
  // same clock as requestAnimationFrame's frame time.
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

  // Kept across loop restarts (resize, settings, pause) so the dash pattern
  // doesn't jump and a stopped graph is redrawn as it was last shown.
  const dashOffsetsRef = useRef([0, 0, 0]);
  const prevAnchorSeqRef = useRef(-1);
  const lastNowRef = useRef<number | null>(null);

  // A layout effect so that when stopped, a canvas cleared by a resize is
  // redrawn before it's painted.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Canvas text can't use CSS variables, so use the inherited font.
    const fontFamily = getComputedStyle(canvas).fontFamily;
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

    const draw = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      if (w === 0 || h === 0) return;
      lastNowRef.current = now;

      const oldestVisibleTime = now - (w - labelAreaWidth) * millisPerPixel;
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
        w,
        h,
        now,
        regions,
        axisConfigs,
        colors,
        prevAnchorSeqRef.current,
        fontFamily,
        isConnected
      );
      axisConfigs.forEach((a, i) => (dashOffsetsRef.current[i] = a.dashOffset));
    };

    if (!isConnected || paused) {
      draw(lastNowRef.current ?? performance.now());
      return;
    }

    let frameId: number;
    let lastRenderTime = 0;
    const animate = (frameTime: number) => {
      frameId = requestAnimationFrame(animate);
      // Frame time rather than performance.now() so the scroll distance per
      // frame stays even when the callback runs late.
      if (frameTime - lastRenderTime < millisPerPixel) return;
      lastRenderTime = frameTime;
      draw(frameTime);
    };
    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [isConnected, paused, width, height, colors, lineStyles, lineWidth]);

  return (
    <Box ref={containerRef} width="100%" height="100%" overflow="hidden">
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className={css({ display: "block" })}
      />
    </Box>
  );
};

export default LiveGraph;
