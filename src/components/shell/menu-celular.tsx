"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as D from "@radix-ui/react-dialog";
import { Menu, X } from "lucide-react";
import type { MenuItem } from "@/components/ui/menus";
import { cn } from "@/lib/utils";

export function MenuCelular({
  nav,
}: {
  nav: { key: string; label: string; items: MenuItem[] }[];
}) {
  const [aberto, setAberto] = useState(false);
  const path = usePathname() ?? "/";

  return (
    <D.Root open={aberto} onOpenChange={setAberto}>
      <D.Trigger
        className="flex items-center justify-center rounded p-1.5 text-white/85 outline-none hover:bg-white/10 hover:text-white lg:hidden"
        aria-label="Menu"
        title="Menu"
      >
        <Menu className="size-5" />
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <D.Content className="fixed inset-y-0 left-0 z-50 flex h-full w-[min(320px,85vw)] flex-col bg-white text-slate-800 shadow-2xl outline-none">
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
            <D.Title className="text-sm font-semibold text-slate-900">Menu</D.Title>
            <D.Close
              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Fechar menu"
            >
              <X className="size-4" />
            </D.Close>
          </div>
          <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Menu principal">
            <div className="space-y-4">
              {nav.map((grupo) => {
                const ativo =
                  grupo.key === "/" ? path === "/" : path.startsWith(grupo.key);
                return (
                  <div
                    key={grupo.key}
                    data-active={ativo ? "true" : undefined}
                    className={cn(
                      "rounded-md border px-2.5 py-2",
                      ativo
                        ? "border-brand-300 bg-brand-50/50"
                        : "border-transparent",
                    )}
                  >
                    <p
                      className={cn(
                        "px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide",
                        ativo ? "text-brand-800" : "text-slate-500",
                      )}
                    >
                      {grupo.label}
                    </p>
                    <div className="space-y-0.5">
                      {grupo.items.map((item, idx) => {
                        if ("separator" in item) {
                          return (
                            <div
                              key={idx}
                              role="separator"
                              className="my-1 h-px bg-slate-200"
                            />
                          );
                        }
                        if ("heading" in item) {
                          return (
                            <p
                              key={idx}
                              className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                            >
                              {item.heading}
                            </p>
                          );
                        }
                        return (
                          <Link
                            key={idx}
                            href={item.href}
                            onClick={() => setAberto(false)}
                            className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100"
                          >
                            {item.label}
                            {item.hint && (
                              <span className="block text-[11.5px] text-slate-500">
                                {item.hint}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 space-y-0.5 border-t border-slate-200 pt-3">
              <Link
                href="/busca"
                onClick={() => setAberto(false)}
                className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100"
              >
                Buscar
              </Link>
              <Link
                href="/ajuda"
                onClick={() => setAberto(false)}
                className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100"
              >
                Ajuda
              </Link>
            </div>
          </nav>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
