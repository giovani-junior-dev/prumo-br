"use server";
import { signIn } from "@/auth";
import { friendlyError } from "@/lib/acao";
import { ipDaRequisicao } from "@/lib/endereco";
import { conferirLimites } from "@/lib/limites";
import {
  conferirCodigo,
  esquemaInstalacao,
  instalar,
  precisaInstalar,
} from "@/lib/servicos/instalacao";

export type InstalacaoState = {
  error?: string;
  fields?: Record<string, string>;
} | undefined;

export async function concluirInstalacao(_: InstalacaoState, fd: FormData): Promise<InstalacaoState> {
  try {
    conferirLimites(fd);
    if (!(await precisaInstalar())) {
      return { error: "Instalação já concluída." };
    }

    const ehDesktop = process.env.PRUMO_DESKTOP === "1";
    if (!ehDesktop) {
      const codigo = String(fd.get("codigo") ?? "");
      if (!codigo.trim()) {
        return {
          error: "Código de instalação inválido.",
          fields: { codigo: "Informe o código de instalação." },
        };
      }
      const resultado = await conferirCodigo(codigo, await ipDaRequisicao());
      if (resultado !== "ok") {
        if (resultado === "vencido") {
          return {
            error: "Código de instalação vencido (vale 24 horas). Reinicie o servidor ou rode npm run instalacao:codigo para gerar outro.",
            fields: { codigo: "Código de instalação vencido (vale 24 horas)." },
          };
        }
        return {
          error: "Código de instalação inválido.",
          fields: { codigo: "Código de instalação inválido." },
        };
      }
    }

    const bruto = {
      name: String(fd.get("name") ?? ""),
      legalName: String(fd.get("legalName") ?? ""),
      cnpj: String(fd.get("cnpj") ?? ""),
      email: String(fd.get("email") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      address: String(fd.get("address") ?? ""),
      city: String(fd.get("city") ?? ""),
      state: String(fd.get("state") ?? ""),
      zip: String(fd.get("zip") ?? ""),
      timezone: String(fd.get("timezone") ?? "America/Sao_Paulo"),
      fiscalYearStart: fd.get("fiscalYearStart") ?? "1",
      adminNome: String(fd.get("adminNome") ?? ""),
      adminEmail: String(fd.get("adminEmail") ?? ""),
      adminSenha: String(fd.get("adminSenha") ?? ""),
      adminConfirmarSenha: String(fd.get("adminConfirmarSenha") ?? ""),
    };

    const parsed = esquemaInstalacao.safeParse(bruto);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key && !fields[key]) fields[key] = issue.message;
      }
      return {
        error: parsed.error.issues.map((i) => i.message).join(" · "),
        fields,
      };
    }

    await instalar(parsed.data);

    await signIn("credentials", {
      email: parsed.data.adminEmail,
      password: parsed.data.adminSenha,
      redirectTo: "/configuracoes/servidor?primeiro-acesso=1",
    });
    return undefined;
  } catch (e) {
    return friendlyError(e);
  }
}
