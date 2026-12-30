# Contratos entre as partes

Os formatos ficam em `packages/shared/src/index.ts`. Este arquivo define rotas, regras e variáveis.

## Regras gerais
- TypeScript ESM executado direto pelo Node 24: imports relativos com extensão `.ts`; sem `enum`, `namespace` ou parameter properties.
- Datas trafegam em ISO 8601; prazos são data/hora locais de America/Sao_Paulo.
- Textos para pessoas em português do Brasil. Código e identificadores em inglês.
- Nunca registrar em log: e-mail, token, conteúdo de PDF ou nome de candidato. Os logs do GitHub Actions são públicos.
- Nunca extrair, guardar ou indexar nomes de candidatos. O site avisa que a lista saiu; não diz quem foi chamado.

## Rotas públicas (mesma origem do site)
| Rota | Entrada | Resposta |
|---|---|---|
| `GET /api/health` | | 200 `{ "ok": true }` |
| `GET /api/universities` | | `universitiesResponseSchema` |
| `GET /api/calls?university=ufmg` | filtro opcional | `callsResponseSchema`, mais recentes primeiro, máx. 100 |
| `POST /api/subscriptions` | `createSubscriptionSchema` | 202 `{ "accepted": true }`, sempre igual, exista ou não o e-mail |
| `POST /api/subscriptions/confirm` | `confirmSubscriptionSchema` | `confirmResponseSchema` |
| `GET /api/subscriptions/me` | `Authorization: Bearer <manageToken>` | `subscriptionSchema` |
| `PUT /api/subscriptions/me` | Bearer + `updateSubscriptionSchema` | `subscriptionSchema` |
| `DELETE /api/subscriptions/me` | Bearer | 204, apaga os dados |
| `POST /api/unsubscribe?token=` | List-Unsubscribe-Post (RFC 8058) | 200 |

Recadastrar um e-mail já confirmado não altera as universidades: envia só um novo link de gestão, dentro da cota de confirmações.

Erros usam `errorResponseSchema`. `GET` nunca altera estado, pois leitores de e-mail abrem links sozinhos.

## Rotas internas (`Authorization: Bearer <COLLECTOR_TOKEN>`)
| Rota | Entrada | Resposta |
|---|---|---|
| `POST /internal/reports` | `collectorReportSchema` | `reportResponseSchema` |
| `PUT /internal/documents/:sha256` | corpo `application/pdf`, máx. 20 MB | 204; a API confere o hash |
| `GET /internal/reviews` | | chamadas com prazo ausente ou `low` |
| `PATCH /internal/calls/:id/deadline` | `deadlineSchema` ou `null` | chamada atualizada |

## Páginas do site
- `/` início, cadastro e estado das fontes; `/chamadas` linha do tempo; `/privacidade`.
- `/confirmar#token=...` exige clique em um botão para confirmar.
- `/gerenciar#token=...` altera ou apaga. O token fica no fragmento para não aparecer em logs.

## Regras de alerta
- Primeira coleta com sucesso de uma universidade é linha de base: grava, não alerta.
- Mesmo `externalId` nunca gera segundo alerta de nova chamada. Mudança de prazo atualiza o registro e vai para revisão, sem novo e-mail no MVP.
- Prazo já vencido não gera alerta, nem chamada publicada há mais de 14 dias.
- Prazo que some da coleta não apaga o já conhecido.
- Prazo ausente ou `low`: avisa sem afirmar a data, com "confira no site oficial".
- Fila de envios no banco, com unicidade por pessoa e chamada, retentativas e reunião de chamadas pendentes em um só e-mail.
- Limite diário de e-mails: `EMAIL_DAILY_LIMIT` (100). Alertas têm prioridade; confirmações usam no máximo 20.
- `ACTIVE_SUBSCRIBERS_LIMIT` (80); acima disso, lista de espera.
- Fonte `stale` após 2 h sem sucesso.

## Variáveis
| Nome | Onde | Uso |
|---|---|---|
| `PUBLIC_BASE_URL` | API | links nos e-mails |
| `COLLECTOR_TOKEN` | API, coletor | rotas internas |
| `TOKEN_SECRET` | API | HMAC dos links de confirmação e gestão |
| `EMAIL_PROVIDER` | API | `resend` ou `mailpit` |
| `EMAIL_FROM` | API | remetente |
| `EMAIL_REPLY_TO` | API | opcional; para onde vão as respostas |
| `RESEND_API_KEY` | API | envio em produção |
| `MAILPIT_URL` | API local | API HTTP do Mailpit, `http://localhost:8025` |
| `TURNSTILE_SECRET` | API | vazio só é aceito com `ENVIRONMENT=local` |
| `PUBLIC_TURNSTILE_SITE_KEY` | build do site | vazio oculta o widget |
| `ENVIRONMENT` | API | `local`, `demo` ou `production` |
| `EMAIL_DAILY_LIMIT`, `ACTIVE_SUBSCRIBERS_LIMIT` | API | limites |
| `GITHUB_DISPATCH_TOKEN`, `GITHUB_REPOSITORY` | Worker | disparar `collect.yml` |
| `HEALTHCHECK_URL` | Worker | verificador externo; ping só se as fontes estiverem em dia e nenhum alerta tiver sido descartado em 24 h |
| `API_BASE_URL` | coletor | padrão `http://localhost:8787` |
| `DATABASE_PATH`, `DOCUMENTS_DIR`, `STATIC_DIR`, `PORT` | API em Node | SQLite, PDFs, site compilado e porta (8787) |

## Bindings do Worker
`DB` (D1), `DOCUMENTS` (R2: `documents/` e `backups/` expiram em 30 dias), `ASSETS` (site compilado em `apps/web/dist`).

Crons: `*/30 * * * *` dispara a coleta; `*/5 * * * *` envia e-mails; `15 6 * * *` backup e limpeza.

Entradas: `apps/api/src/worker.ts` (Cloudflare) e `apps/api/src/node.ts` (Docker e AWS). Migrações em `apps/api/migrations/`.
