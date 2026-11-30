# Como contribuir com o Prumo

Obrigado pelo interesse em contribuir! Antes de abrir um pull request, siga as orientações abaixo.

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
