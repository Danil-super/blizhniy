"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, MapPin, Search } from "lucide-react";
import { cities, cityPreferenceKey, region } from "@/lib/data";

const sortedCities = [...cities].sort((left, right) => left.name.localeCompare(right.name, "ru"));
const cityOptions = [{ slug: region.slug, name: region.name }, ...sortedCities];

function savedCityCookie() {
  const key = cityPreferenceKey + "=";
  return document.cookie.split("; ").find(item => item.startsWith(key))?.slice(key.length);
}

function writeCityCookie(slug: string) {
  document.cookie = `${cityPreferenceKey}=${slug}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

export function HeaderControls({ placement = "desktop", searchCity }: { placement?: "desktop" | "mobile"; searchCity?: string }) {
  const [preferredCity, setPreferredCity] = useState(region.slug);
  const selectedCity = searchCity ?? preferredCity;
  const [cityMenuOpen, setCityMenuOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState("");
  const cityMenuId = useId();
  const citySearchId = useId();
  const cityTriggerRef = useRef<HTMLButtonElement>(null);
  const cityMenuRef = useRef<HTMLDivElement>(null);
  const citySearchInputRef = useRef<HTMLInputElement>(null);
  const selectedCityName = cityOptions.find((item) => item.slug === selectedCity)?.name ?? region.name;
  const filteredCityOptions = useMemo(() => {
    const normalizedQuery = cityQuery.trim().toLowerCase();

    if (!normalizedQuery) {
      return sortedCities;
    }

    return sortedCities.filter((city) => {
      const normalizedName = city.name.toLowerCase();
      return normalizedName.startsWith(normalizedQuery) || normalizedName.includes(normalizedQuery);
    });
  }, [cityQuery]);

  useEffect(() => {
    if (!cityMenuOpen) {
      return;
    }

    citySearchInputRef.current?.focus();
  }, [cityMenuOpen]);

  useEffect(() => {
    function syncCity() {
      let slug = savedCityCookie();
      if (!slug) {
        try { slug = localStorage.getItem(cityPreferenceKey) ?? undefined; } catch { /* Storage may be disabled. */ }
        if (slug && cityOptions.some(city => city.slug === slug)) {
          writeCityCookie(slug);
          if (savedCityCookie() === slug) window.dispatchEvent(new Event(cityPreferenceKey));
        }
      }
      setPreferredCity(cityOptions.find(city => city.slug === slug)?.slug ?? region.slug);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === cityPreferenceKey) {
        syncCity();
      }
    }
    syncCity();
    window.addEventListener(cityPreferenceKey, syncCity);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(cityPreferenceKey, syncCity);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    function handleDocumentClick(event: MouseEvent) {
      if (!cityMenuRef.current?.contains(event.target as Node)) {
        setCityMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleDocumentClick);
    return () => document.removeEventListener("mousedown", handleDocumentClick);
  }, []);

  function closeCityMenu() {
    setCityMenuOpen(false);
    cityTriggerRef.current?.focus();
  }

  function handleRegionChange(citySlug: string) {
    writeCityCookie(citySlug);
    try { localStorage.setItem(cityPreferenceKey, citySlug); } catch { /* The cookie still stores the preference. */ }
    window.dispatchEvent(new Event(cityPreferenceKey));
    setCityQuery("");
    closeCityMenu();
    if (searchCity && searchCity !== citySlug) {
      const url = new URL(window.location.href);
      url.searchParams.set("city", citySlug);
      url.searchParams.delete("page");
      url.searchParams.delete("cursor");
      window.location.assign(url.href);
    }
  }

  const mobile = placement === "mobile";

  return (
    <div
      className={`relative ${mobile ? "block lg:hidden" : "hidden lg:block"}`}
      ref={cityMenuRef}
      onKeyDown={(event) => {
        if (cityMenuOpen && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeCityMenu();
        }
      }}
      onBlur={(event) => {
        if (cityMenuOpen && !event.currentTarget.contains(event.relatedTarget)) {
          setCityMenuOpen(false);
        }
      }}
    >
      <button
        type="button"
        ref={cityTriggerRef}
        onClick={() => {
          setCityQuery("");
          setCityMenuOpen((current) => !current);
        }}
        className={`relative z-20 flex min-h-11 items-center gap-2 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 px-2 text-left text-[13px] text-slate-950 shadow-sm transition hover:border-emerald-200 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 md:min-h-11 md:text-sm ${
          mobile ? "w-full" : "w-44 xl:w-48"
        }`}
        aria-expanded={cityMenuOpen}
        aria-controls={cityMenuOpen ? cityMenuId : undefined}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-[#2f8f12] shadow-sm md:h-9 md:w-9">
            <MapPin className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <span className="sr-only">Регион</span>
          <span className="min-w-0 font-semibold leading-5 md:whitespace-normal">{selectedCityName === region.name ? "Во всех регионах" : selectedCityName}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition ${cityMenuOpen ? "rotate-180" : ""}`} />
      </button>
      {cityMenuOpen ? (
        <div
          className={`absolute top-[calc(100%+8px)] z-[120] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10 ${
            mobile ? "left-0 right-0 w-full" : "right-0 w-72"
          }`}
          id={cityMenuId}
          role="group"
          aria-label="Выбор региона"
        >
          <div className="mb-2 flex h-10 items-center rounded-lg border border-slate-200 bg-white px-3 text-slate-500 focus-within:border-[#0875d1]">
            <Search className="h-4 w-4 shrink-0" />
            <label className="sr-only" htmlFor={citySearchId}>Поиск города</label>
            <input
              id={citySearchId}
              ref={citySearchInputRef}
              value={cityQuery}
              onChange={(event) => setCityQuery(event.target.value)}
              className="ym-disable-keys min-w-0 flex-1 border-0 bg-transparent px-2 text-sm font-semibold text-slate-900 outline-none placeholder:text-slate-600"
              placeholder="Введите город"
              autoComplete="off"
            />
          </div>
          <button
            type="button"
            onClick={() => handleRegionChange(region.slug)}
            className={`flex h-10 w-full items-center justify-between rounded-lg px-3 text-left text-sm font-semibold transition ${
              selectedCity === region.slug ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-50 hover:text-blue-800"
            }`}
            aria-current={selectedCity === region.slug || undefined}
          >
            <span>Во всех регионах</span>
            {selectedCity === region.slug ? <span className="h-2 w-2 rounded-full bg-[#0875d1]" /> : null}
          </button>
          <div className="mt-1 max-h-64 overflow-y-auto">
            {filteredCityOptions.length ? (
              filteredCityOptions.map((city) => {
                const active = city.slug === selectedCity;

                return (
                  <button
                    key={city.slug}
                    type="button"
                    onClick={() => handleRegionChange(city.slug)}
                    className={`flex h-10 w-full items-center justify-between rounded-lg px-3 text-left text-sm font-semibold transition ${
                      active ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-50 hover:text-blue-800"
                    }`}
                    aria-current={active || undefined}
                  >
                    <span>{city.name}</span>
                    {active ? <span className="h-2 w-2 rounded-full bg-[#0875d1]" /> : null}
                  </button>
                );
              })
            ) : (
              <p className="px-3 py-3 text-sm font-semibold text-slate-500">Город не найден</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
