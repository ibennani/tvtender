"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Top-bar link that marks itself as the current page (underline indicator in globals.css). */
export function NavLink({ href, exact, title, children }: { href: string; exact?: boolean; title?: string; children: React.ReactNode }) {
  const path = usePathname() ?? "";
  const active = exact ? path === href : path === href || path.startsWith(`${href}/`);
  return (
    <Link href={href} title={title} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
      {children}
    </Link>
  );
}
