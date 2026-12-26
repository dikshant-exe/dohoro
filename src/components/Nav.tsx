"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "@/components/Icon";

interface Entry { href: string; label: string; icon: IconName }
const GROUPS: { label: string; links: Entry[] }[] = [
  {
    label: "Build",
    links: [
      { href: "/", label: "Home", icon: "home" },
      { href: "/teach", label: "Teach a task", icon: "record" },
      { href: "/library", label: "Workflows", icon: "flow" },
    ],
  },
  {
    label: "Operate",
    links: [
      { href: "/runs/new", label: "Run", icon: "play" },
      { href: "/inbox", label: "To review", icon: "review" },
      { href: "/runs", label: "History", icon: "history" },
      { href: "/email", label: "Email", icon: "mail" },
    ],
  },
  {
    label: "App",
    links: [
      { href: "/settings", label: "Settings", icon: "settings" },
      { href: "/legal", label: "Terms and privacy", icon: "legal" },
    ],
  },
];
const SAMPLE: Entry[] = [
  { href: "/portal", label: "Sample portal", icon: "portal" },
  { href: "/mailbox", label: "Sample mailbox", icon: "inbox" },
];

export default function Nav() {
  const pathname = usePathname();
  const [pending, setPending] = useState(0);
  const [offline, setOffline] = useState(false);
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname; // the small-screen menu closes itself when you move
  const seen = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/inbox?count=1")
        .then((r) => {
          if (!r.ok) throw new Error();
          return r.json();
        })
        .then((d) => {
          if (!alive) return;
          const count: number = d.pending ?? 0;
          // Tell you when something new needs a yes, even if you're in another window.
          if (seen.current !== null && count > seen.current && document.hidden && window.Notification) {
            const note = () => new Notification("Dohoro", { body: "Something is waiting for your approval." });
            if (Notification.permission === "granted") note();
            else if (Notification.permission === "default") void Notification.requestPermission().then((p) => p === "granted" && note());
          }
          seen.current = count;
          setPending(count);
          setOffline(false);
        })
        .catch(() => alive && setOffline(true));
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pathname]);

  const link = (l: Entry) => {
    const active =
      pathname === l.href ||
      (l.href !== "/" && l.href !== "/runs" && pathname.startsWith(l.href)) ||
      (l.href === "/library" && pathname.startsWith("/workflows/")) ||
      (l.href === "/runs" && pathname.startsWith("/runs/") && pathname !== "/runs/new");
    return (
      <Link
        key={l.href}
        href={l.href}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors ${
          active ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--line)]" : "text-[var(--ink-soft)] hover:bg-[var(--line)]/60 hover:text-[var(--ink)]"
        }`}
      >
        <Icon name={l.icon} className={`h-4 w-4 ${active ? "text-[var(--accent)]" : ""}`} />
        <span>{l.label}</span>
        {l.href === "/inbox" && pending > 0 && (
          <span className="tnum ml-auto rounded-full bg-[var(--accent)] px-1.5 text-xs font-semibold text-white">{pending}</span>
        )}
      </Link>
    );
  };

  return (
    <header className="border-b border-[var(--line)] bg-[var(--bg-sunken)] md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 md:px-5 md:pt-5">
        <Link href="/" className="flex items-center gap-2 text-base font-semibold">
          <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ink)] text-xs font-bold text-[var(--bg)]">D</span>
          Dohoro
        </Link>
        <button
          type="button"
          className="relative flex min-h-10 items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-raised)] px-3 text-sm font-medium md:hidden"
          aria-expanded={open}
          aria-controls="app-menu"
          onClick={() => setOpenAt(open ? null : pathname)}
        >
          <Icon name={open ? "close" : "menu"} />
          Menu
          {pending > 0 && <span className="tnum rounded-full bg-[var(--accent)] px-1.5 text-xs font-semibold text-white">{pending}</span>}
        </button>
      </div>
      <div id="app-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setOpenAt(null); }} className={`${open ? "block" : "hidden"} px-3 pb-4 text-sm md:flex md:min-h-[calc(100vh-4rem)] md:flex-col md:pt-2`}>
        <nav aria-label="Main" className="space-y-3">
          {GROUPS.map((g) => (
            <div key={g.label} className="flex flex-col gap-0.5">
              <p aria-hidden="true" className="px-2.5 pb-0.5 text-xs font-medium text-[var(--ink-soft)]">{g.label}</p>
              {g.links.map(link)}
            </div>
          ))}
        </nav>
        <nav aria-label="Practice" className="mt-4 flex flex-col gap-0.5 border-t border-[var(--line)] pt-3 md:mt-auto">
          <span className="px-2.5 pb-0.5 text-xs text-[var(--ink-soft)]">Practice with fake data</span>
          {SAMPLE.map(link)}
        </nav>
      </div>
      {offline && (
        <p role="alert" className="fixed inset-x-0 bottom-0 z-50 bg-red-700 px-4 py-2 text-center text-sm text-white">
          Can’t reach Dohoro. Check that it is still running; this page reconnects by itself.
        </p>
      )}
    </header>
  );
}
