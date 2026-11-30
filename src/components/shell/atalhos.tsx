"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import * as D from "@radix-ui/react-dialog";
import { Keyboard, X } from "lucide-react";
import { atalhoDoEvento, type Atalho } from "@/lib/atalhos";

function editavel(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

function Tecla({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11.5px] text-slate-700">{children}</kbd>;
}

/** Atalhos de teclado (spec 12, N05) e a lista deles, aberta pela tecla ? ou pelo botão da barra. */
export function Atalhos({ atalhos }: { atalhos: Atalho[] }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const acao = atalhoDoEvento(
        { key: e.key, code: e.code, altKey: e.altKey, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, repeat: e.repeat, editavel: editavel(e.target) },
        atalhos,
      );
      if (!acao) return;
      e.preventDefault();
      if (acao.tipo === "ir") {
        setAberto(false);
        router.push(acao.href);
      } else if (acao.tipo === "ajuda") {
        setAberto(true);
      } else {
        const busca = document.querySelector<HTMLInputElement>('input[aria-label="Busca global"]');
        // Em tela estreita a busca da barra fica escondida: vai para a página de busca.
        if (busca && busca.offsetParent !== null) {
          busca.focus();
          busca.select();
        } else router.push("/busca");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [atalhos, router]);

  return (
    <D.Root open={aberto} onOpenChange={setAberto}>
      <D.Trigger className="hidden rounded p-1.5 text-white/80 outline-none hover:bg-white/10 hover:text-white md:block" aria-label="Atalhos de teclado" title="Atalhos de teclado (?)">
        <Keyboard className="size-[18px]" />
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <D.Content className="fixed left-1/2 top-[10vh] z-50 max-h-[80vh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 overflow-y-auto rounded-lg border bg-white p-5 shadow-2xl">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <D.Title className="text-base font-semibold text-slate-900">Atalhos de teclado</D.Title>
              <D.Description className="mt-0.5 text-[12.5px] text-slate-500">Não valem enquanto o cursor está num campo de texto.</D.Description>
            </div>
            <D.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
              <X className="size-4" />
            </D.Close>
          </div>
          <div className="w-full overflow-x-auto">
            <table className="w-full text-[13px]">
              <tbody className="divide-y">
                {atalhos.map((a) => (
                  <tr key={a.tecla}>
                    <td className="py-1.5 text-slate-700">{a.rotulo}</td>
                    <td className="whitespace-nowrap py-1.5 text-right">
                      <Tecla>Alt</Tecla> + <Tecla>Shift</Tecla> + <Tecla>{a.tecla}</Tecla>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1.5 text-slate-700">Buscar</td>
                  <td className="py-1.5 text-right">
                    <Tecla>/</Tecla>
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-700">Mostrar esta lista</td>
                  <td className="py-1.5 text-right">
                    <Tecla>?</Tecla>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
