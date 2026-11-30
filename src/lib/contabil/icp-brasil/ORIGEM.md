# Certificados da ICP-Brasil

Usados por `src/lib/contabil/icp-brasil.ts` para conferir se o certificado que assinou a NF-e encadeia até uma raiz da ICP-Brasil (spec 13, X11).
Gerados por `node scripts/icp-brasil.mjs` a partir do repositório oficial do ITI (Instituto Nacional de Tecnologia da Informação):

- Repositório: https://www.gov.br/iti/pt-br/assuntos/repositorio
- Raízes: http://acraiz.icpbrasil.gov.br/credenciadas/RAIZ/ICP-Brasil.crt (v1) e http://acraiz.icpbrasil.gov.br/credenciadas/RAIZ/ICP-Brasilv<N>.crt (v2 a v13)
- ACs credenciadas: http://acraiz.icpbrasil.gov.br/credenciadas/CertificadosAC-ICP-Brasil/ACcompactado.zip
- Baixado em: 2026-11-16

A validade é conferida na data de emissão da nota (dhEmi): raiz ou AC vencida hoje ainda vale para nota emitida dentro da validade dela.

## Raízes

| Arquivo | Titular | Válido de | Válido até | SHA-256 do certificado |
|---|---|---|---|---|
| raizes/ICP-Brasilv1.pem | Autoridade Certificadora Raiz Brasileira v1 | 2008-07-29 | 2021-07-29 | cbd8ed38d4a2d677d453d70dd8890af4f6374cba6299943f1ab3a6936c6fd795 |
| raizes/ICP-Brasilv2.pem | Autoridade Certificadora Raiz Brasileira v2 | 2010-06-21 | 2023-06-21 | fb47d92a9909fd4fa9bec02737543e1f3514ced747407a8d9cfa397b0915067c |
| raizes/ICP-Brasilv3.pem | Autoridade Certificadora Raiz Brasileira v3 | 2010-06-21 | 2023-06-21 | 1226ebf38af7335ffb346de68840d5652d9be7413a65b989375edac6a7f16172 |
| raizes/ICP-Brasilv4.pem | Autoridade Certificadora Raiz Brasileira v4 | 2015-04-23 | 2035-04-23 | f0c15afd258fb674e7a96e1a50ff873149364b9ec70d4d93c7a9f1eb6060d020 |
| raizes/ICP-Brasilv5.pem | Autoridade Certificadora Raiz Brasileira v5 | 2016-03-02 | 2029-03-02 | caa53fc6091c6951887c976e378f6ef89aa6377c55d97b6475422b71ed7e9b17 |
| raizes/ICP-Brasilv6.pem | Autoridade Certificadora Raiz Brasileira v6 | 2018-12-28 | 2038-12-28 | 3bdb9b509352f1d3d71c2bf64d9a38a4e6cebda27809d77f7ac476cbde6e314a |
| raizes/ICP-Brasilv7.pem | Autoridade Certificadora Raiz Brasileira v7 | 2018-12-28 | 2038-12-28 | 5657e70580eb678983f3ed7dfce091d84cae6549389a47fccda8d0e4dc2cf576 |
| raizes/ICP-Brasilv8.pem | Autoridade Certificadora Raiz Brasileira v8 | 2018-09-25 | 2031-09-25 | cd5406f61a8d5d08a3797da044be669c555c2d8b821d67577f0a2ce3a1a277e1 |
| raizes/ICP-Brasilv9.pem | Autoridade Certificadora Raiz Brasileira v9 | 2018-09-25 | 2031-09-25 | cdd1149dcfc137c4c34fa844cf592cfbfea05cb13b770ad5e1f0c7fc8c9c43bf |
| raizes/ICP-Brasilv10.pem | Autoridade Certificadora Raiz Brasileira v10 | 2019-07-01 | 2032-07-01 | 6e0bff069a26994c15de2c4888cc54af84882e5495b7fbf66be9ccffec7489f6 |
| raizes/ICP-Brasilv11.pem | Autoridade Certificadora Raiz Brasileira v11 | 2019-07-01 | 2032-07-01 | 1406710058180fa4081aab3f246f1702429c552a11fa3143b84c88cb3ab8e5e7 |
| raizes/ICP-Brasilv12.pem | Autoridade Certificadora Raiz Brasileira v12 | 2024-10-22 | 2037-10-22 | d8478e37ce19c690cf657381e68fe600e4e1a042536830f06847e03e554c4b01 |
| raizes/ICP-Brasilv13.pem | Autoridade Certificadora Raiz Brasileira v13 | 2025-02-14 | 2045-02-14 | 2b07d0bc02c4a6e0478ed22d0d99e8f97e1827b269097696a7feb6aad30c3ac8 |

## Intermediárias

`intermediarias.pem`: 180 certificados de AC do pacote ACcompactado.zip (SHA-256 do zip: 391420ce15fa59ce9d78b7a077f6622510505de877fe6ff234a2cdf53c561b03), cada um precedido de uma linha de comentário com o arquivo de origem, o titular, o emissor e a validade. Ficam de fora as raízes (já em `raizes/`).

## Autorizadoras da NF-e (protocolo da SEFAZ, M1)

Usadas por `src/lib/contabil/nfe-autorizadoras.ts`. O protocolo de autorização (protNFe do nfeProc) só fica AUTORIZADA quando o protNFe tem assinatura que confere, o certificado encadeia na ICP-Brasil na data de recebimento e a base do CNPJ do titular (8 posições) está nesta lista. Certificado da base do CNPJ do emitente nunca vale. protNFe sem assinatura fica "protocolo informado no arquivo, sem assinatura da SEFAZ", com aviso.

**O que AUTORIZADA quer dizer.** AUTORIZADA quer dizer "assinado por certificado de uma base autorizadora", e não "consultado na SEFAZ". O sistema não consulta a SEFAZ: não vê cancelamento, denegação nem evento posterior à autorização. Por isso o rótulo é "Protocolo assinado pela autorizadora (CNPJ base X)", e a prévia e o histórico mostram SEMPRE, inclusive quando AUTORIZADA, a chave de 44 posições e o link da Consulta Pública do Portal Nacional da NF-e: https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g= (menu "Consultar NF-e" do portal).

Fonte oficial dos autorizadores e dos endereços: Portal Nacional da NF-e, "Relação de Serviços Web" (https://www.nfe.fazenda.gov.br/portal/WebServices.aspx), consultado em 2026-11-16. Autorizadores: AM, BA, GO, MG, MS, MT, PE, PR, RS, SP, SVAN, SVRS, SVC-AN, SVC-RS e AN (Ambiente Nacional). A UF que usa SVAN, SVRS, SVC-AN ou SVC-RS está na mesma página.

O CNPJ de cada autorizadora foi lido do certificado ICP-Brasil (SSL EV, campo serialNumber do titular) do servidor oficial de NF-e listado no portal, em 2026-11-16. Onde o certificado do servidor não traz CNPJ, a fonte está na linha.

| Base do CNPJ | Titular | Autorizadores | Fonte |
|---|---|---|---|
| 04312377 | Secretaria de Estado da Fazenda do Amazonas | AM | certificado de nfe.sefaz.am.gov.br (04312377000137) |
| 13937073 | Secretaria da Fazenda do Estado da Bahia | BA | certificado de nfe.sefaz.ba.gov.br (13937073000156) |
| 01409655 | Secretaria de Estado da Economia de Goiás | GO | certificado de nfe.sefaz.go.gov.br (01409655000180) |
| 16907746 | Secretaria de Estado de Fazenda de Minas Gerais | MG | certificado de nfe.fazenda.mg.gov.br sem CNPJ (AC Valid, fora da ICP-Brasil); CNPJ 16.907.746/0001-13 na relação oficial de órgãos e CNPJ da SEF-MG: https://www.fazenda.mg.gov.br/governo/contadoria_geral/relacao_orgaos_entidades_cnpj |
| 02935843 | Secretaria de Estado de Fazenda de Mato Grosso do Sul | MS | certificado de nfe.sefaz.ms.gov.br (02935843000105) |
| 58290502 | Secretaria de Estado de Fazenda de Mato Grosso | MT | certificado de nfe.sefaz.mt.gov.br (58290502000184) |
| 10572014 | Secretaria da Fazenda de Pernambuco | PE | certificado de nfe.sefaz.pe.gov.br (10572014000133) |
| 76545011 | CELEPAR, operadora da NF-e da SEFA-PR | PR | certificado de nfe.sefa.pr.gov.br (76545011000119) |
| 87958674 | Secretaria da Fazenda do Rio Grande do Sul | RS, SVRS, SVC-RS | CNPJ 87.958.674/0001-81 da SEFAZ-RS (servidores operados pela PROCERGS); confirmado na base pública da Receita |
| 87124582 | PROCERGS, operadora da SEFAZ-RS, SVRS e SVC-RS | RS, SVRS, SVC-RS | certificados de nfe.sefazrs.rs.gov.br e nfe.svrs.rs.gov.br (87124582000104) |
| 46377222 | Secretaria da Fazenda e Planejamento de São Paulo | SP | certificado de nfe.fazenda.sp.gov.br (46377222000129) |
| 00394460 | Ministério da Fazenda (Receita Federal), Ambiente Nacional | AN, SVAN, SVC-AN | raiz do CNPJ da Receita Federal (00.394.460); confirmada na base pública da Receita |
| 33683111 | SERPRO, operador do AN, SVAN e SVC-AN | AN, SVAN, SVC-AN | certificado de www.sefazvirtual.fazenda.gov.br (SERPRO, sem CNPJ); CNPJ 33.683.111/0001-07 do SERPRO |

**Confirmação do revisor (4ª rodada da spec 13, 16/11/2026).** As 13 bases de CNPJ da tabela foram conferidas uma a uma na base pública de CNPJ da Receita Federal. Todas existem e são do titular indicado, e nenhuma ficou sem prova. Os itens que antes vinham de fonte mais fraca também foram confirmados: a SEFAZ-RS (87958674), antes só num blog comercial, e a raiz da Receita Federal (00394460), antes tirada de uma filial.

Limite conhecido: o certificado que assina o protNFe pode não ser o do servidor. Se uma autorizadora assinar com certificado fora da ICP-Brasil (como o TLS de MG e do SVAN hoje), o protocolo fica "não conferido", com o aviso e a Consulta Pública: o sistema nunca mostra AUTORIZADA sem prova. Para atualizar: conferir a página de serviços do portal e o titular dos certificados (por exemplo `openssl s_client -connect <host>:443 -servername <host> | openssl x509 -noout -subject`).
