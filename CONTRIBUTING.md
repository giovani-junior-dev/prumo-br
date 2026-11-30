# Como contribuir com o Prumo

Obrigado pelo interesse. O Prumo é mantido pela **Script7**, e toda mudança passa pela avaliação dela antes de entrar no projeto.

## Situação atual: contribuições de código fechadas

Neste momento o repositório **não recebe pull requests nem issues** de fora da equipe. O código é aberto para você usar, estudar e modificar sob a AGPL-3.0, mas as mudanças no projeto principal são feitas pela Script7.

**Quer sugerir algo?** Envie sua ideia, melhoria ou relato de problema pela página de sugestões: <https://prumo.script7.com.br/#sugestao>. A Script7 avalia cada envio; o que for aprovado entra no planejamento do Prumo.

**Falha de segurança?** Siga a [política de segurança](SECURITY.md), em privado.

## Quando as contribuições abrirem

As regras abaixo valem quando a Script7 reabrir os pull requests:

1. **Combine antes.** Mande a proposta pela página de sugestões e espere o aceite antes de escrever código.
2. **Aceite o CLA.** No primeiro pull request, o robô pede o aceite do [Termo de Cessão de Contribuição](CLA.md). Sem o aceite, o pull request não é avaliado.
3. **Aprovação do mantenedor.** A branch `main` é protegida: nada entra sem revisão e aprovação da Script7.
4. Siga o fluxo de branches, commits, TDD e validação abaixo.

## Fluxo de branches

Crie uma branch a partir da branch principal usando um dos prefixos abaixo:

- `feat/<nome>` — nova funcionalidade
- `fix/<nome>` — correção de bug
- `chore/<nome>` — manutenção, configuração ou dependências
- `docs/<nome>` — documentação

## Padrão de commits

Use [Conventional Commits](https://www.conventionalcommits.org/) com a primeira linha tendo **no máximo 72 caracteres**, em português ou inglês claro:

```
fix(vendas): corrige cálculo de retenção na fatura
feat(relatorios): adiciona filtro por centro de custo
docs: atualiza guia de variáveis de ambiente
```

## TDD (desenvolvimento guiado por testes)

Para qualquer correção de bug ou nova regra de negócio:

1. **Vermelho:** escreva ou ajuste um teste em `tests/` reproduzindo o problema ou o comportamento esperado e confirme que ele falha.
2. **Verde:** implemente a mudança mínima para o teste passar.
3. **Refatoração:** limpe o código mantendo todos os testes verdes.

## Comandos de validação

Antes de enviar sua branch, rode e garanta que todos passam sem erros:

```bash
npm run typecheck   # verificação de tipos TypeScript
npm test            # testes unitários de lógica pura (Vitest)
npm run test:int    # testes de integração contra SQLite de teste
npm run build       # geração do Prisma Client, banco e build de produção
```

Para mudanças em telas, fluxos ou rotas, rode também o smoke contra o build de produção:

```bash
PORT=3000 npm run smoke
```

## O que um PR precisa ter

- Escopo focado em um único problema ou funcionalidade.
- Testes automatizados cobrindo a mudança (novos ou atualizados).
- Todos os comandos de validação acima passando (`typecheck`, `test`, `test:int` e `build`).
- Descrição clara do que foi alterado, por quê e como validar.
- Nenhum segredo, token, dado pessoal real ou arquivo `.env` versionado.
