"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BriefcaseBusiness, Home, LogIn, PlusCircle, Store, UserRound } from "lucide-react";
import { useEffect, useRef } from "react";
import { useAuthState } from "@/components/auth/useAuthState";

export function MobileBottomNav() {
  const pathname = usePathname();
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame = 0;
    const revealFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        const bar = navigation.current;
        if (!focused?.matches(".app-shell :focus-visible") || focused.closest('dialog, [role="dialog"]') || !bar?.getClientRects().length) return;

        const target = focused.getBoundingClientRect();
        const obstruction = bar.getBoundingClientRect();
        if (target.right <= obstruction.left || target.left >= obstruction.right || target.top >= obstruction.bottom) return;

        const space = 8;
        const shift = Math.min(target.bottom - obstruction.top + space, target.top - space);
        if (shift > 0) window.scrollBy({ top: shift, behavior: "instant" });
      });
    };
    const resized = new ResizeObserver(revealFocus);
    const trackFocus = () => {
      resized.disconnect();
      const focused = document.activeElement;
      const shell = focused?.closest(".app-shell");
      if (!shell || !focused?.matches(":focus-visible") || focused.closest('dialog, [role="dialog"]')) return;

      // A status or error message can move a focused control without changing focus.
      for (let node: Element | null = focused; node && node !== shell; node = node.parentElement) resized.observe(node);
      revealFocus();
    };
    document.addEventListener("focusin", trackFocus);
    window.addEventListener("resize", revealFocus);
    trackFocus();
    return () => {
      document.removeEventListener("focusin", trackFocus);
      window.removeEventListener("resize", revealFocus);
      resized.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const { state } = useAuthState();
  const signedIn = state === "signed-in" || state === "admin";
  const checkingAuth = state === "loading" || state === "unavailable";
  const authHref = signedIn || checkingAuth ? "/cabinet" : "/auth";
  const authLabel = signedIn || checkingAuth ? "Профиль" : "Вход";
  const AuthIcon = signedIn || checkingAuth ? UserRound : LogIn;

  const items = [
    { href: "/", label: "Главная", icon: Home },
    { href: "/rabota", label: "Работа", icon: BriefcaseBusiness },
    { href: "/razmestit/obyavlenie", label: "Разместить", icon: PlusCircle, primary: true },
    { href: "/yarmarka-masterov", label: "Ярмарка", icon: Store },
    { href: authHref, label: authLabel, icon: AuthIcon },
  ];

  return (
    <nav ref={navigation} className="mobile-bottom-nav pointer-events-none md:hidden" aria-label="Мобильная навигация">
      <div className="pointer-events-auto grid w-full grid-cols-[repeat(2,minmax(0,1fr))_minmax(max-content,1.3fr)_repeat(2,minmax(0,1fr))] gap-1 rounded-[1.75rem] border border-white/70 bg-white p-1.5 shadow-[0_18px_55px_rgba(15,23,42,0.18),0_1px_0_rgba(255,255,255,0.9)_inset] ring-1 ring-slate-900/5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== "/" && pathname?.startsWith(item.href));

          return (
            <Link
              key={item.href}
              href={item.href}
              className={
                item.primary
                  ? "flex min-w-0 -translate-y-1 flex-col items-center justify-center gap-1 rounded-2xl bg-gradient-to-b from-green-700 to-green-800 px-1 py-2 text-[10px] font-bold leading-none text-white shadow-[0_14px_28px_rgba(10,163,55,0.28)] ring-1 ring-white/35 transition active:translate-y-0"
                  : `flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 text-[10px] font-bold leading-none transition ${
                      active ? "bg-slate-950/7 text-[#0875d1] shadow-sm ring-1 ring-white/65" : "text-slate-700 hover:bg-white/55 hover:text-[#0875d1]"
                    }`
              }
            >
              <Icon className={item.primary ? "h-6 w-6 shrink-0 drop-shadow-sm" : "h-5 w-5 shrink-0"} />
              <span className={item.primary ? "whitespace-nowrap" : "max-w-full truncate whitespace-nowrap"}>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
