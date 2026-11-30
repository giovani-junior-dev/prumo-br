"use client";
import Link from "next/link";
import { ChevronDown, MoreVertical } from "lucide-react";
import * as DM from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";
import { buttonVariants, type ButtonProps } from "./button";

export type MenuItem = { label: string; href: string; hint?: string } | { separator: true } | { heading: string };

function Items({ items }: { items: MenuItem[] }) {
  return (
    <>
      {items.map((i, idx) => {
        if ("separator" in i) return <DM.Separator key={idx} className="my-1 h-px bg-slate-200" />;
        if ("heading" in i)
          return (
            <DM.Label key={idx} className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {i.heading}
            </DM.Label>
          );
        return (
          <DM.Item key={idx} asChild>
            <Link href={i.href} className="block rounded px-2 py-1.5 text-[13px] text-slate-700 outline-none hover:bg-slate-100 focus:bg-slate-100">
              {i.label}
              {i.hint && <span className="block text-[11.5px] text-slate-500">{i.hint}</span>}
            </Link>
          </DM.Item>
        );
      })}
    </>
  );
}

export function CardMenu({ items }: { items: MenuItem[] }) {
  return (
    <DM.Root modal={false}>
      <DM.Trigger className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Mais opções">
        <MoreVertical className="size-4" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={4} className="z-50 min-w-[200px] rounded-md border bg-white p-1 shadow-lg">
          <Items items={items} />
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

/** Botão com menu suspenso (ex.: "Novo ▾"). */
export function MenuButton({
  label,
  items,
  variant = "outline",
  size,
  icon,
  align = "end",
  className,
}: {
  label: React.ReactNode;
  items: MenuItem[];
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  icon?: React.ReactNode;
  align?: "start" | "end";
  className?: string;
}) {
  return (
    <DM.Root modal={false}>
      <DM.Trigger className={cn(buttonVariants({ variant, size }), className)} aria-label={typeof label === "string" ? undefined : "Criar"}>
        {icon}
        {label}
        <ChevronDown className="!size-3.5 opacity-70" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align={align} sideOffset={4} className="z-50 min-w-[220px] rounded-md border bg-white p-1 shadow-lg">
          <Items items={items} />
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

/** Item de navegação do topo com submenu. */
export function NavMenu({ label, items, active }: { label: string; items: MenuItem[]; active: boolean }) {
  return (
    <DM.Root modal={false}>
      <DM.Trigger
        className={cn(
          "relative flex h-full items-center gap-1 px-3 text-[13.5px] font-medium text-white/85 outline-none transition-colors hover:bg-white/10 hover:text-white data-[state=open]:bg-white/10",
          active && "text-white after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-t after:bg-brand-400",
        )}
      >
        {label}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="start" sideOffset={0} className="z-50 min-w-[230px] rounded-b-md border bg-white p-1 shadow-xl">
          <Items items={items} />
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
