# Operação

Para quem cuida do serviço. Rode os comandos na raiz do repositório, em Bash. Os que usam `wrangler` exigem acesso à conta da Cloudflare; os que usam `gh`, acesso ao GitHub.

```sh
export CFG=infra/cloudflare/wrangler.jsonc
export API=https://ENDERECO-DO-SITE
d1() { npx wrangler d1 execute DB --remote -c "$CFG" --command "$1"; }
```

Nunca cole e-mail, token ou trecho de PDF em issue, commit ou log do GitHub Actions: tudo isso é público.

## Uma fonte quebrou

Sinal: uma universidade com `error` ou `stale` (mais de 2 h sem sucesso) no site.

1. Veja o motivo:
   ```sh
   d1 "SELECT university_id, last_status, last_success_at, last_error FROM sources"
   ```
2. Repita no computador, sem enviar nada:
   ```sh
   npm start -w @fui-chamado/collector -- --only ufmg --dry-run
   ```
3. Se o site da universidade estiver fora do ar, espere a próxima coleta.
4. Se a página mudou, corrija `apps/collector/src/adapters/ufmg.ts` e inclua um teste com o novo formato, **sem nomes reais**.
5. Depois do deploy, rode `gh workflow run collect.yml` e confira o passo 1 de novo.

Chamadas publicadas durante a falha ainda geram aviso, se o prazo não tiver vencido e elas estiverem entre as mais recentes da página.

Não mude o `externalId` de chamadas já gravadas: elas pareceriam novas e gerariam avisos repetidos.

## A coleta parou

Sinal: todas as fontes em `stale`, ou alerta do verificador externo (`HEALTHCHECK_URL`). Ele também dispara quando uma única fonte passa de 2 h sem sucesso.

1. Veja as execuções. Uma execução aparece como falha se qualquer universidade falhar.
   ```sh
   gh run list --workflow collect.yml --limit 10
   ```
2. **Não há execuções:** confira se o workflow foi desativado e dispare uma.
   ```sh
   gh workflow list --all
   gh workflow enable collect.yml
   gh workflow run collect.yml
   ```
   Se só o disparo manual funciona, veja se o `GITHUB_DISPATCH_TOKEN` venceu.
3. **Execução ignorada:** falta a variável `API_BASE_URL` no GitHub.
4. **`HTTP 401` ao enviar:** o `COLLECTOR_TOKEN` do GitHub é diferente do que está no Worker.
5. Erros do Worker: painel da Cloudflare ou `npx wrangler tail -c "$CFG"`.

## Prazo para revisão

Entram na fila chamadas sem prazo, com prazo de baixa confiança ou cujo prazo mudou. O aviso já saiu; a revisão corrige o que o site mostra. **Ninguém recebe um novo e-mail.**

```sh
read -rs COLLECTOR_TOKEN   # cole o valor; ele não aparece na tela
curl -fsS -H "Authorization: Bearer $COLLECTOR_TOKEN" "$API/internal/reviews"
```

Abra o `sourceUrl`, confira o prazo e grave usando o `id` da chamada:

```sh
curl -fsS -X PATCH "$API/internal/calls/ID-DA-CHAMADA/deadline" \
  -H "Authorization: Bearer $COLLECTOR_TOKEN" -H "Content-Type: application/json" \
  -d '{"date":"2027-02-10","time":"17:00","confidence":"high"}'
```

- Documento sem hora: `"time":null`.
- Documento sem prazo: envie só `null` como corpo.
- `"confidence":"low"` mantém a chamada na fila.

## E-mails falhando ou perto do limite

```sh
d1 "SELECT kind, status, count(*) AS total FROM messages GROUP BY kind, status"
d1 "SELECT send_day, count(*) AS total FROM messages WHERE send_day IS NOT NULL GROUP BY send_day ORDER BY send_day DESC"
```

| O que aparece | O que fazer |
|---|---|
| `queued` parado e 100 no dia | O limite acabou. A fila continua sozinha à meia-noite UTC (21h em Brasília). |
| Soma do mês perto de 3.000 | Pare novos cadastros ou mude de plano. O código não controla o limite mensal. |
| Log com `unauthorized` | Chave do Resend inválida ou domínio não verificado. Corrija; a fila tenta a cada 15 minutos. |
| Log com `throttled` | O Resend recusou por limite. A fila tenta a cada 15 minutos. |
| `failed` | Foi recusado, falhou 10 vezes ou ficou 7 dias na fila. Veja o motivo no painel do Resend. |

Para tentar de novo um aviso que falhou, **confirme antes no painel do Resend que ele não saiu**: depois de 24 h, a proteção contra envio duplicado não vale mais.

```sh
d1 "UPDATE messages SET status = 'queued', attempts = 0, next_attempt_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'ID-DA-MENSAGEM' AND status = 'failed' AND person_id IS NOT NULL"
```

Antes de aumentar `EMAIL_DAILY_LIMIT` ou `ACTIVE_SUBSCRIBERS_LIMIT`, confira os [limites atuais do Resend](https://resend.com/docs/knowledge-base/account-quotas-and-limits).

## Restaurar

- **Código:** `npx wrangler rollback -c "$CFG"`. As migrações do banco não são desfeitas.
- **Banco, até 7 dias:** [Time Travel do D1](https://developers.cloudflare.com/d1/reference/time-travel/).
- **Banco, de 8 a 30 dias:** backup diário no R2.

O passo a passo está em [infra/cloudflare/README.md](../infra/cloudflare/README.md#voltar-atrás-e-restaurar). Pause coleta e envios antes. A restauração **traz de volta quem apagou o cadastro depois daquela data**: apague essas pessoas de novo antes de religar.

## Pedido de exclusão

A própria pessoa consegue apagar pelo link de gestão, no fim de cada aviso. Se perdeu o link, basta se cadastrar de novo com o mesmo e-mail para receber outro.

Se ela pedir a você, confirme que o pedido veio do próprio endereço e rode:

```sh
read -r EMAIL   # em minúsculas, sem aspas
[[ "$EMAIL" == *"'"* ]] && echo "PARE: endereço com aspas simples"
d1 "DELETE FROM messages WHERE status = 'queued' AND person_id = (SELECT id FROM persons WHERE email = '$EMAIL')"
d1 "DELETE FROM persons WHERE email = '$EMAIL'"
d1 "SELECT count(*) AS restantes FROM persons WHERE email = '$EMAIL'"
```

O resultado deve ser `0`. O endereço ainda fica até 7 dias no Time Travel, até 30 dias nos backups e no histórico do Resend. Diga isso na resposta. A vaga liberada é preenchida na limpeza diária.

## Trocar segredos

Gere com `openssl rand -hex 32` e grave com `npx wrangler secret put NOME -c "$CFG"`.

| Segredo | Cuidado |
|---|---|
| `COLLECTOR_TOKEN` | Troque no Worker e no GitHub (`gh secret set COLLECTOR_TOKEN`). Entre um e outro, a coleta falha; depois rode `gh workflow run collect.yml`. |
| `TOKEN_SECRET` | **Invalida todos os links já enviados**, inclusive os de descadastro. Troque só se vazar. Quem precisar pede outro link pelo cadastro. |
| `RESEND_API_KEY` | Crie a nova, troque, confira um envio e só então revogue a antiga. |
| `TURNSTILE_SECRET` | Deve ser do mesmo widget que a chave pública usada no site. |
| `GITHUB_DISPATCH_TOKEN` | Tem vencimento. Anote a data e troque antes. |

Se um segredo vazou, revogue primeiro e investigue depois.
