"use client";
import { usePathname } from "next/navigation";
import * as P from "@radix-ui/react-popover";
import { NavMenu, type MenuItem } from "@/components/ui/menus";

export function MainNav({ nav }: { nav: { key: string; label: string; items: MenuItem[] }[] }) {
  const path = usePathname() ?? "/";
  return (
    <nav className="hidden items-stretch lg:flex lg:min-w-[auto] lg:flex-initial lg:shrink lg:overflow-visible">
      {nav.map((n) => (
        <NavMenu key={n.key} label={n.label} items={n.items} active={n.key === "/" ? path === "/" : path.startsWith(n.key)} />
      ))}
    </nav>
  );
}

export function Popover({ trigger, children, label }: { trigger: React.ReactNode; children: React.ReactNode; label: string }) {
  return (
    <P.Root>
      <P.Trigger className="rounded p-1.5 text-white/80 outline-none hover:bg-white/10 hover:text-white" aria-label={label} title={label}>
        {trigger}
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={6} className="z-50 w-64 rounded-md border bg-white p-1 text-slate-800 shadow-xl">
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
