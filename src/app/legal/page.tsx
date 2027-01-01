import type { Metadata } from "next";
import { LEGAL_VERSION, PRIVACY, TERMS, type Section } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms and privacy – Dohoro" };

const Part = ({ title, sections }: { title: string; sections: Section[] }) => (
  <section className="space-y-4">
    <h2 className="text-lg font-semibold">{title}</h2>
    {sections.map((s) => (
      <div key={s.title} className="space-y-2">
        <h3 className="font-medium">{s.title}</h3>
        {s.text.map((t) => (
          <p key={t} className="text-sm text-[var(--ink-soft)]">{t}</p>
        ))}
      </div>
    ))}
  </section>
);

export default function LegalPage() {
  return (
    <main className="max-w-2xl space-y-8 pt-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight">Terms and privacy</h1>
        <p className="mt-1 text-sm text-[var(--ink-soft)]">
          Version {LEGAL_VERSION}. Dohoro uses other open-source software:{" "}
          <a className="underline" href="/third-party-notices.txt">licences and notices</a>.
        </p>
      </div>
      <Part title="Terms of use" sections={TERMS} />
      <Part title="Privacy" sections={PRIVACY} />
    </main>
  );
}
