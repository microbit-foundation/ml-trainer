/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 *
 * Polyfills for APIs missing from the oldest engine we support.
 */

/**
 * `AbortSignal.timeout` shipped in Safari 16.0, but we support from iOS 15.4.
 */
if (typeof AbortSignal.timeout !== "function") {
  AbortSignal.timeout = (milliseconds) => {
    const controller = new AbortController();
    setTimeout(
      () =>
        controller.abort(new DOMException("signal timed out", "TimeoutError")),
      milliseconds
    );
    return controller.signal;
  };
}
