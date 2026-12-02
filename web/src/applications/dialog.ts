import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError } from '../api';

/**
 * A window card for the keyboard (0.18.0): it comes into view and takes the focus when it opens (screen readers announce
 * it; a field the window focused itself keeps it), Escape closes it unless `canClose` is false (sending, saving), and
 * when it closes the focus goes back to the button that opened it. Spread `dialogProps` on the window's root element.
 */
export function useDialog<T extends HTMLElement>(onClose: () => void, canClose = true) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const can = useRef(canClose);
  can.current = canClose;
  // Read during the first render: a field with autoFocus takes the focus at commit, before any effect runs.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  useEffect(() => {
    const el = ref.current;
    el?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => {
      // Only when the focus was lost with the window (it was inside it): never pull it away from where the person went.
      const now = document.activeElement;
      if (opener?.isConnected && (now === null || now === document.body || el?.contains(now))) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  const onKeyDown = (e: KeyboardEvent<T>) => {
    if (e.key !== 'Escape' || !can.current) return;
    e.stopPropagation();
    close.current();
  };
  return { ref, dialogProps: { ref, tabIndex: -1, onKeyDown } };
}

/** Busy or "sent but not saved": the package itself is fine. Never reload for these. */
const KEEP = new Set(['sentNotSaved', 'packageBusy', 'packageSending']);

/**
 * The server refused because the package is no longer what this window shows (already sent, changed meanwhile,
 * reminder already done): the editor must load the package again, otherwise "Try again" can never work.
 */
export function isStale(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'CONFLICT' && !KEEP.has(err.reason ?? '');
}
