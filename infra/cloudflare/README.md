# Produção na Cloudflare

| Quem | Cuida de |
|---|---|
| Terraform | banco D1, bucket R2 e expiração dos arquivos, Turnstile, domínio próprio, DNS da Resend |
| wrangler | código do Worker, site, bindings, variáveis, segredos, crons e tabelas do D1 (migrações) |

Não declare `routes` no `wrangler.jsonc` nem crie o Worker pelo Terraform: um desfaria o trabalho do outro.

## Primeiro deploy

Rode tudo na raiz do repositório, em Bash. Você precisa de Terraform 1.11+ e de um token de API da Cloudflare com escrita em D1, R2, Turnstile, Workers Scripts e, com domínio próprio, DNS. O R2 precisa ser ativado antes no painel.

1. Crie os recursos:
   ```sh
   export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
   cp infra/cloudflare/terraform.tfvars.example infra/cloudflare/terraform.tfvars   # preencha
   terraform -chdir=infra/cloudflare init
   terraform -chdir=infra/cloudflare apply
   ```
2. Troque todo `SUBSTITUA` do `wrangler.jsonc`. O ID do banco sai de `terraform -chdir=infra/cloudflare output d1_database_id`.
3. Verifique o domínio de envio na Resend (`resend_records` no `terraform.tfvars`, depois `apply`). Sem domínio próprio verificado, a Resend só entrega para o e-mail do dono da conta.
4. Crie `infra/cloudflare/.env.production` (já ignorado pelo Git) com os segredos do Worker da tabela abaixo, no formato `NOME=valor`.
5. Publique:
   ```sh
   npm ci
   PUBLIC_TURNSTILE_SITE_KEY=$(terraform -chdir=infra/cloudflare output -raw turnstile_site_key) npm run build -w @fui-chamado/web
   npx wrangler d1 migrations apply DB --remote -c infra/cloudflare/wrangler.jsonc
   npx wrangler deploy -c infra/cloudflare/wrangler.jsonc --secrets-file infra/cloudflare/.env.production
   curl https://SEU_ENDERECO/api/health
   ```
   Apague `.env.production` depois de guardar os valores em um gerenciador de senhas.
6. No GitHub, em Settings > Secrets and variables > Actions, defina os itens da tabela. A partir daí `deploy.yml` publica sozinho após o CI verde na main. Rode a primeira coleta à mão, em Actions > Coleta, marcando "Todas as chamadas da edição": ela grava o histórico sem gerar avisos.
7. Domínio próprio, se houver: defina `worker_hostname`, inclua o endereço em `turnstile_domains` e rode `apply`. Depois troque `PUBLIC_BASE_URL` e `API_BASE_URL`, e use `"workers_dev": false`.

## Segredos e variáveis

Todos são definidos pela pessoa responsável pelo projeto.

| Nome | Onde | Origem |
|---|---|---|
| `COLLECTOR_TOKEN` | Worker e segredo do GitHub, mesmo valor | `openssl rand -hex 32` |
| `TOKEN_SECRET` | Worker | `openssl rand -hex 32`. Trocar invalida os links já enviados |
| `TURNSTILE_SECRET` | Worker | `terraform -chdir=infra/cloudflare output -raw turnstile_secret` |
| `RESEND_API_KEY` | Worker | painel da Resend, só com permissão de envio |
| `GITHUB_DISPATCH_TOKEN` | Worker | token fine-grained só deste repositório, com Actions: write. Anote o vencimento |
| `HEALTHCHECK_URL` | Worker, opcional | verificador externo |
| `CLOUDFLARE_API_TOKEN` | segredo do GitHub | token separado, só com Workers Scripts e D1: escrita |
| `CLOUDFLARE_ACCOUNT_ID` | segredo do GitHub | painel da Cloudflare |
| `API_BASE_URL` | variável do GitHub | endereço do site, sem barra no final |
| `PUBLIC_TURNSTILE_SITE_KEY` | variável do GitHub | `terraform -chdir=infra/cloudflare output turnstile_site_key` |

Para trocar um segredo do Worker: `npx wrangler secret put NOME -c infra/cloudflare/wrangler.jsonc`.

## Estado do Terraform

O estado é local (`terraform.tfstate`) e **contém o segredo do Turnstile em texto puro**. O Git o ignora; nunca o versione nem o envie como artefato do CI. Guarde uma cópia cifrada: sem ele, o Terraform tentará criar tudo de novo. Se perder, recupere com `terraform import`. O CI só valida, nunca aplica.

O banco e o bucket têm `prevent_destroy`; para apagá-los de verdade, remova essa proteção antes.

## Voltar atrás e restaurar

**Código:** `deploy.yml` volta sozinho se a verificação falhar. À mão: `npx wrangler rollback -c infra/cloudflare/wrangler.jsonc`. O rollback não desfaz migrações, por isso toda migração precisa funcionar também com a versão anterior do código.

**Banco, até 7 dias (plano gratuito):** a restauração substitui o banco atual. Anote o bookmark que o comando devolve: ele desfaz a operação.
```sh
npx wrangler d1 time-travel restore fui-chamado --timestamp=2026-01-31T12:00:00Z -c infra/cloudflare/wrangler.jsonc
```

**Banco, de 8 a 30 dias:** o Worker grava um JSON por dia em `backups/`. O arquivo contém e-mails: trabalhe fora do repositório e apague tudo no final. Pause antes a coleta e os envios, deixando `"crons": []` no `wrangler.jsonc` e publicando.
```sh
WRANGLER_CONFIG=$PWD/infra/cloudflare/wrangler.jsonc
DIR=$(mktemp -d)
npx wrangler r2 object get fui-chamado-documents/backups/2026-01-31.json --remote --file "$DIR/backup.json" -c "$WRANGLER_CONFIG"
node --input-type=module - "$DIR/backup.json" > "$DIR/restore.sql" <<'JS'
import { readFileSync } from "node:fs";
const { tables } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const sql = (v) => (v === null ? "NULL" : typeof v === "number" ? v : `'${String(v).replaceAll("'", "''")}'`);
for (const name of Object.keys(tables).reverse()) console.log(`DELETE FROM ${name};`);
for (const [name, rows] of Object.entries(tables))
  for (const row of rows)
    console.log(`INSERT INTO ${name} (${Object.keys(row)}) VALUES (${Object.values(row).map(sql)});`);
// Não reenviar o que estava na fila naquele dia.
console.log("UPDATE messages SET status = 'cancelled' WHERE status IN ('queued', 'sending');");
JS
npx wrangler d1 execute DB --remote --file "$DIR/restore.sql" -c "$WRANGLER_CONFIG"
rm -r "$DIR"
```
O esquema do banco precisa ser o mesmo do dia do backup. Restaurar traz de volta quem apagou o cadastro depois daquela data: apague essas pessoas de novo antes de religar os crons.
