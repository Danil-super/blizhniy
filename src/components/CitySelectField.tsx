"use client";

import {useEffect,useId,useRef,useState} from "react";
import {ChevronDown} from "lucide-react";
import {cities,region} from "@/lib/data";

const sortedCities = [...cities].sort((a,b) => a.name.localeCompare(b.name,"ru"));
const normalize = (text:string) => text.trim().toLocaleLowerCase("ru").replaceAll("ё","е").replace(/[,\s]+/g," ");
const cityRequired = "Выберите город из списка.";

export function CitySelectField({
  defaultValue = "",
  label,
  name = "city",
  required = false,
  withRegion = false,
  submitCityOnly = false,
  onValueChange,
}: {
  defaultValue?: string;
  label: string;
  name?: string;
  required?: boolean;
  withRegion?: boolean;
  submitCityOnly?: boolean;
  onValueChange?: (value:string) => void;
}) {
  const format = (city:string) => withRegion && city ? `${city}, ${region.name}` : city;
  const defaultCity = withRegion ? defaultValue.split(",")[0].trim() : defaultValue;
  const isKnownCity = sortedCities.some(city => city.name === defaultCity);
  const initialCity = isKnownCity || (withRegion && !submitCityOnly) ? defaultCity : "";
  const available = sortedCities.map(city => city.name);
  if (initialCity && !available.includes(initialCity)) available.unshift(initialCity);

  const [query,setQuery] = useState(format(initialCity));
  const [selected,setSelected] = useState(initialCity);
  const [open,setOpen] = useState(false);
  const [active,setActive] = useState(-1);
  const [invalid,setInvalid] = useState(false);
  const id = useId(), listId = `${id}-cities`, errorId = `${id}-error`;
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const term = query === format(selected) ? "" : normalize(query);
  const byCity = available.filter(city => normalize(city).includes(term));
  const matches = byCity.length ? byCity : available.filter(city => normalize(format(city)).includes(term));

  useEffect(() => {
    function closeOutside(event:PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown",closeOutside);
    return () => document.removeEventListener("pointerdown",closeOutside);
  }, []);

  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({block:"nearest"});
  }, [open,active,listId]);

  function select(city:string) {
    setSelected(city);
    onValueChange?.(city);
  }

  function choose(city:string) {
    const field = input.current;
    if (!field || field.matches(":disabled")) return;
    field.setCustomValidity("");
    field.value = format(city);
    setQuery(field.value);
    select(city);
    setOpen(false);
    setInvalid(false);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  }

  return <div ref={root} className="form-field relative grid min-w-0 max-w-full gap-1.5 sm:gap-2" data-field-size="sm"
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setOpen(false);
      if (input.current && !input.current.validity.valid) setInvalid(true);
    }}>
    <label htmlFor={id} className="break-words text-sm font-bold text-slate-700">{label}</label>
    <div className="relative min-w-0">
      <input type="hidden" name={name} value={submitCityOnly ? selected : format(selected)} />
      <input id={id} ref={input} role="combobox" data-city-selection
        aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
        value={query} required={required} maxLength={120} autoComplete="off"
        placeholder={withRegion ? "Начните вводить город или регион" : "Начните вводить город"}
        className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white py-2 pl-3 pr-11 text-base text-slate-950 outline-none placeholder:text-slate-500 focus:border-[#0875d1] focus:ring-2 focus:ring-blue-100"
        onFocus={event => { if (selected) event.currentTarget.select(); setActive(-1); setOpen(true); }}
        onChange={event => {
          const next = event.target.value.replace(/[^\p{L}\s,-]/gu,"");
          const city = available.find(item => normalize(item) === normalize(next) || normalize(format(item)) === normalize(next));
          event.currentTarget.setCustomValidity(next && !city ? cityRequired : "");
          setQuery(next);
          select(city ?? "");
          setActive(-1);
          setOpen(true);
          setInvalid(false);
        }}
        onInvalid={() => setInvalid(true)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            const direction = event.key === "ArrowDown" ? 1 : -1;
            if (!matches.length) return;
            setActive(index => {
              if (index < 0) return direction === 1 ? 0 : matches.length - 1;
              return (index + direction + matches.length) % matches.length;
            });
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            if (matches[active]) choose(matches[active]);
            else if (selected) setOpen(false);
            else if (matches.length===1) choose(matches[0]);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
          }
        }} />
      <button type="button" className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-xl text-slate-500 hover:text-blue-700"
        aria-label={`${label} — ${open ? "закрыть подсказки" : "открыть подсказки"}`} aria-expanded={open}
        aria-controls={open ? listId : undefined} onMouseDown={event => event.preventDefault()}
        onClick={() => { if (open) setOpen(false); else { input.current?.focus(); setActive(-1); setOpen(true); } }}>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />
      </button>
    </div>
    {open && <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
      <ul id={listId} role="listbox" aria-label="Населённые пункты" className="max-h-60 overflow-y-auto overscroll-contain p-1">
        {matches.map((city,index) => <li key={city} id={`${listId}-${index}`} role="option" aria-selected={city===selected}
          className={`min-h-11 cursor-pointer rounded-lg px-3 py-2 text-sm leading-6 [overflow-wrap:anywhere] ${index===active || city===selected ? "bg-blue-50 text-blue-800" : "text-slate-900 hover:bg-slate-50"}`}
          onMouseDown={event => event.preventDefault()} onClick={() => {choose(city);input.current?.blur();}}>
          <span className="font-semibold">{city}</span>{withRegion && <span className="text-slate-600">, {region.name}</span>}
        </li>)}
      </ul>
      {!matches.length && <p role="status" className="px-3 py-2 text-sm text-slate-600">Город не найден в справочнике.</p>}
    </div>}
    {invalid && <p id={errorId} role="alert" className="text-sm text-rose-700">{cityRequired}</p>}
  </div>;
}
