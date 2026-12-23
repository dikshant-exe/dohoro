import type { Metadata } from "next";
import type { ReactNode } from "react";
import Agree from "@/components/Agree";
import Nav from "@/components/Nav";
import "./globals.css";

// Every page is built for each request so Next.js can put that request's one-time number on its scripts.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dohoro",
  description: "Show a browser task once, then repeat it for a whole list. Runs on your computer.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased md:flex">
        <a href="#content" className="skip-link">Skip to content</a>
        <Nav />
        <Agree />
        <div id="content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1240px] flex-1 px-4 pb-20 outline-none md:px-8 lg:px-10">{children}</div>
      </body>
    </html>
  );
}
