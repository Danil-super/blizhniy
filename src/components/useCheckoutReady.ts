"use client";
import {useEffect, useState, type RefObject} from 'react';

// Location, profession and photo controls can finish updating after the input event.
export function useCheckoutReady(
  formRef: RefObject<HTMLFormElement | null>,
  enabled: boolean,
  validate: (form: HTMLFormElement) => boolean,
) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const form = formRef.current;
    if (!enabled || !form) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setReady(validate(form)));
    };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    const observer = new MutationObserver(update);
    observer.observe(form, {
      subtree: true, attributes: true, childList: true,
      attributeFilter: ['value', 'disabled', 'data-reference-state', 'data-photo-preparing'],
    });
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      form.removeEventListener('input', update);
      form.removeEventListener('change', update);
    };
  }, [enabled, formRef, validate]);
  return ready;
}
