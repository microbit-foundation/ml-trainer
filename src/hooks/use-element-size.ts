/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { RefObject, useLayoutEffect, useState } from "react";

/**
 * Observed border-box size of an element, or undefined before first measure.
 *
 * Measures in a layout effect so the first real size is rendered before the
 * browser paints.
 */
export const useElementSize = (
  ref: RefObject<HTMLElement | null>
): { width: number; height: number } | undefined => {
  const [size, setSize] = useState<
    { width: number; height: number } | undefined
  >(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
};
