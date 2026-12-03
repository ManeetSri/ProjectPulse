/** Shared pieces of the public legal pages. Server components; no session is read. */
import { BrandMark } from "./brand";
import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL, LEGAL_PAGES } from "@/lib/legal";
import { textLink } from "./ui";

export const operator = () => LEGAL.operator || "the person or organisation that runs this ProjectPulse site";

export function Contact() {
  return LEGAL.contactEmail
    ? <>Write to <a className="font-medium text-accent-text hover:underline" href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>.</>
    : <>A contact address has not been published yet. Until it is, ask the person who invited you or who gave you this address.</>;
}

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={`flex flex-wrap justify-center gap-x-4 gap-y-1 ${className}`}>
      {LEGAL_PAGES.map((p) => <Link key={p.href} href={p.href} className={textLink}>{p.label}</Link>)}
    </nav>
  );
}

export function LegalPage({ title, intro, sections }: { title: string; intro: ReactNode; sections: { id: string; title: string; body: ReactNode }[] }) {
  return (
    <div className="min-h-dvh bg-sidebar">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-12 max-w-3xl items-center justify-between gap-3 px-4">
          <Link href="/" className="flex items-center gap-2" aria-label="ProjectPulse home">
            <BrandMark />
            <span className="text-sm font-semibold tracking-tight">ProjectPulse</span>
          </Link>
          <Link href="/login" className={textLink}>Sign in</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <article className="card p-5 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-xs text-muted">Last updated {LEGAL.updated}</p>
          <div className="mt-4 text-[13px] leading-6">{intro}</div>
          <nav aria-label="Contents" className="mt-5 rounded-md border border-line bg-surface-2 p-3">
            <ol className="list-decimal space-y-0.5 pl-5 text-[13px]">{sections.map((s) => <li key={s.id}><a className="hover:text-accent-text hover:underline" href={`#${s.id}`}>{s.title}</a></li>)}</ol>
          </nav>
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} className="mt-7 scroll-mt-4">
              <h2 className="text-base font-semibold">{i + 1}. {s.title}</h2>
              <div className="mt-2 space-y-2 text-[13px] leading-6 break-words [&_a]:font-medium [&_a]:text-accent-text [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5">{s.body}</div>
            </section>
          ))}
        </article>
        <LegalLinks className="mt-5" />
      </main>
    </div>
  );
}
