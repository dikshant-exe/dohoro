"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Btn } from "@/components/ui";
import { call } from "@/lib/client";

/** Shown once, and again when the terms change. */
export default function Agree() {
  const pathname = usePathname();
  const [needed, setNeeded] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    call<{ accepted: boolean }>("/api/accept").then((d) => setNeeded(!d.accepted)).catch(() => undefined);
  }, []);

  // The terms must stay readable, and the sample portal is what workflows practise on.
  const shown = needed && pathname !== "/legal" && !pathname.startsWith("/portal");
  // A modal dialog keeps the keyboard and screen readers inside it until you have answered.
  useEffect(() => {
    if (!shown) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    // Refusing the key itself: Chromium ignores onCancel on a second Escape and closes anyway.
    const stay = (e: KeyboardEvent) => e.key === "Escape" && e.preventDefault();
    window.addEventListener("keydown", stay);
    return () => window.removeEventListener("keydown", stay);
  }, [shown]);
  if (!shown) return null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="agree-title"
      onCancel={(e) => e.preventDefault()}
      // For any other way of closing it, such as a phone's back gesture, it is opened again.
      onClose={() => dialog.current?.showModal()}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg bg-[var(--bg-raised)] p-0 text-[var(--ink)] shadow-xl backdrop:bg-black/50"
    >
      <div className="space-y-4 p-6 text-sm">
        <h2 id="agree-title" className="text-lg font-semibold">Before you start</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Only automate websites and accounts you are allowed to. Some websites forbid it.</li>
          <li>Email only people who expect to hear from you.</li>
          <li>Dohoro comes with no warranty. You check and approve what it does.</li>
          <li>Your data stays on your computer.</li>
        </ul>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
          <span>
            I have read and agree to the <a className="underline" href="/legal">terms and privacy notice</a>.
          </span>
        </label>
        {error && <p role="alert" className="text-red-800">{error}</p>}
        <Btn
          disabled={!ticked}
          onClick={() => void call("/api/accept", {}).then(() => setNeeded(false)).catch((e) => setError((e as Error).message))}
        >
          Agree and continue
        </Btn>
      </div>
    </dialog>
  );
}
