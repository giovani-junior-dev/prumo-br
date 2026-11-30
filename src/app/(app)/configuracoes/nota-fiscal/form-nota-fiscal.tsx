"use client";

import { useCallback, useState } from "react";
import { salvarNota, testarNotaAcao } from "@/app/acoes/nota";
import { Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";

export interface ConfigNotaInicial {
  provedor: "NENHUM" | "FOCUS" | "ASAAS";
  ambiente: "HOMOLOGACAO" | "PRODUCAO";
  chaveSalva: boolean;
  inscricaoMunicipal: string;
  serie: string;
  proximoNumero: number | null;
  codigoServicoMunicipal: string;
  itemListaServico: string;
  codigoTributacaoNacional: string;
  aliquotaIss: number | null;
}

export function FormNotaFiscal({ cfg }: { cfg: ConfigNotaInicial }) {
  const [provedor, setProvedor] = useState(cfg.provedor);
  const [ambiente, setAmbiente] = useState(cfg.ambiente);
  const [chave, setChave] = useState("");
  const [inscricaoMunicipal, setInscricaoMunicipal] = useState(cfg.inscricaoMunicipal);
  const [serie, setSerie] = useState(cfg.serie);
  const [proximoNumero, setProximoNumero] = useState(cfg.proximoNumero != null ? String(cfg.proximoNumero) : "");
  const [codigoTributacaoNacional, setCodigoTributacaoNacional] = useState(cfg.codigoTributacaoNacional);
  const [codigoServicoMunicipal, setCodigoServicoMunicipal] = useState(cfg.codigoServicoMunicipal);
  const [itemListaServico, setItemListaServico] = useState(cfg.itemListaServico);
  const [aliquotaIss, setAliquotaIss] = useState(
    cfg.aliquotaIss != null ? String(cfg.aliquotaIss).replace(".", ",") : "",
  );

  const limparChave = useCallback(() => setChave(""), []);

  return (
    <>
      {ambiente === "PRODUCAO" && (
        <Alert tone="warning">Produção: as notas emitidas têm valor fiscal.</Alert>
      )}

      {provedor === "ASAAS" && (
        <Alert tone="info">
          Os dados fiscais da empresa (regime, certificado, inscrição) ficam no painel do Asaas, em Notas fiscais.
        </Alert>
      )}

      <ActionForm action={salvarNota} onOk={limparChave} className="card space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Provedor">
            <Select
              name="provedor"
              value={provedor}
              onChange={(e) => setProvedor(e.target.value as ConfigNotaInicial["provedor"])}
            >
              <option value="NENHUM">Nenhum (desligado)</option>
              <option value="FOCUS">Focus NFe</option>
              <option value="ASAAS">Asaas</option>
            </Select>
          </Field>
          <Field label="Ambiente">
            <Select
              name="ambiente"
              value={ambiente}
              onChange={(e) => setAmbiente(e.target.value as ConfigNotaInicial["ambiente"])}
            >
              <option value="HOMOLOGACAO">Homologação</option>
              <option value="PRODUCAO">Produção</option>
            </Select>
          </Field>
        </div>

        {provedor === "FOCUS" && (
          <Field label="Token da Focus NFe" hint="Deixe em branco para manter o salvo">
            <Input
              type="password"
              name="chave"
              autoComplete="new-password"
              value={chave}
              onChange={(e) => setChave(e.target.value)}
              placeholder={cfg.chaveSalva ? "••••••••" : ""}
            />
          </Field>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Inscrição municipal">
            <Input
              name="inscricaoMunicipal"
              value={inscricaoMunicipal}
              onChange={(e) => setInscricaoMunicipal(e.target.value)}
            />
          </Field>
          <Field label="Série (opcional)">
            <Input
              name="serie"
              value={serie}
              onChange={(e) => setSerie(e.target.value)}
            />
          </Field>
          <Field label="Próximo número (opcional)">
            <Input
              type="number"
              name="proximoNumero"
              value={proximoNumero}
              onChange={(e) => setProximoNumero(e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Código de tributação nacional (cTribNac)" hint="6 dígitos do padrão nacional">
            <Input
              name="codigoTributacaoNacional"
              value={codigoTributacaoNacional}
              onChange={(e) => setCodigoTributacaoNacional(e.target.value)}
              placeholder="010701"
            />
          </Field>
          <Field label="Código do serviço municipal">
            <Input
              name="codigoServicoMunicipal"
              value={codigoServicoMunicipal}
              onChange={(e) => setCodigoServicoMunicipal(e.target.value)}
            />
          </Field>
          <Field label="Item da lista de serviço (LC 116)" hint="Ex.: 01.07">
            <Input
              name="itemListaServico"
              value={itemListaServico}
              onChange={(e) => setItemListaServico(e.target.value)}
              placeholder="01.07"
            />
          </Field>
          <Field label="Alíquota do ISS (%)" hint="Ex.: 2,00">
            <Input
              name="aliquotaIss"
              inputMode="decimal"
              value={aliquotaIss}
              onChange={(e) => setAliquotaIss(e.target.value)}
              placeholder="2,00"
            />
          </Field>
        </div>

        <div className="flex justify-end border-t pt-3">
          <Submit>Salvar</Submit>
        </div>
      </ActionForm>

      <div className="card space-y-3 p-5">
        <ActionForm action={testarNotaAcao} className="flex flex-col items-start gap-2">
          <Submit variant="outline">Testar</Submit>
        </ActionForm>
      </div>
    </>
  );
}
