"use client";

import { useEffect, useRef } from "react";
import lottie, { type AnimationItem } from "lottie-web/build/player/lottie_light";
import eyesAnimation from "../../../eyes.json";

export function ListingViewIcon() {
  const iconRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!iconRef.current) {
      return undefined;
    }

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation: AnimationItem = lottie.loadAnimation({
      animationData: eyesAnimation,
      autoplay: !prefersReducedMotion,
      container: iconRef.current,
      loop: !prefersReducedMotion,
      renderer: "svg",
      rendererSettings: {
        preserveAspectRatio: "xMidYMid meet",
      },
    });

    if (prefersReducedMotion) {
      animation.goToAndStop(0, true);
    }

    return () => {
      animation.destroy();
    };
  }, []);

  return <span ref={iconRef} className="block h-5 w-5 shrink-0 overflow-hidden leading-none sm:h-6 sm:w-6" aria-hidden="true" />;
}
