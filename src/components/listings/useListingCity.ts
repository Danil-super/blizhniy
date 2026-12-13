"use client";

import { useEffect } from "react";
import { cityPreferenceKey, selectedListingCity } from "@/lib/data";

export function useListingCity(city: string | undefined, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    function syncFeedCity() {
      if (selectedListingCity(document.cookie) === city) return;
      const url = new URL(window.location.href);
      url.searchParams.delete("page");
      window.location.replace(url.href);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === cityPreferenceKey) syncFeedCity();
    }
    syncFeedCity();
    window.addEventListener(cityPreferenceKey, syncFeedCity);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(cityPreferenceKey, syncFeedCity);
      window.removeEventListener("storage", onStorage);
    };
  }, [city, enabled]);
}

export function ListingCitySync({ city }: { city?: string }) {
  useListingCity(city);
  return null;
}
