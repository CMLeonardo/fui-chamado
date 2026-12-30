# Fui Chamado?

Aviso gratuito, por e-mail, quando uma universidade publica nova chamada da lista de espera do Sisu.

> **Situação:** em desenvolvimento. Ainda não foi publicado e não envia avisos a ninguém.

## O que faz

- Verifica as páginas oficiais de UFMG, UFG, Unilab e UFRPE. A UFSCar ficou de fora: o `robots.txt` dela proíbe robôs na página de chamadas.
- Avisa quem segue a universidade, com o link oficial e o prazo, quando foi possível lê-lo.
- Funciona sem senha: a pessoa confirma o e-mail e pode mudar ou apagar o cadastro por um link.

## O que não faz

- **Não sabe quem foi chamado.** Avisa que a lista saiu; a pessoa precisa abri-la e procurar o próprio nome.
- **Não substitui o site oficial.** O aviso pode atrasar, falhar ou trazer um prazo lido errado. Vale o que a universidade publica.
- Não faz matrícula e não tem vínculo com o MEC nem com as universidades.

## Como funciona

```mermaid
flowchart LR
  U["Páginas oficiais"] --> C["Coletor<br/>GitHub Actions"]
  C -->|relatório| W["API e site<br/>Cloudflare Worker"]
  W -->|a cada 30 min| C
  W <--> D[("Banco D1")]
  W --> R[("PDFs e backups<br/>R2")]
  W -->|a cada 5 min| E["Resend"]
  E --> P["Estudante"]
  P -->|cadastro| W
```

No computador, o Docker Compose troca a Cloudflare por Node com SQLite, e o Resend pelo Mailpit, que só mostra os e-mails na tela.

As decisões e seus motivos estão em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Rodar localmente

Você precisa de Docker com Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
```

- Site: http://localhost:8787
- E-mails enviados: http://localhost:8025

Para coletar uma vez (**acessa os sites reais das universidades**):

```sh
docker compose run --rm --build collector --all   # primeira coleta; depois, sem --all
```

A primeira coleta de cada universidade só registra o que já existe e não gera avisos.

Para parar: `docker compose down`. Com `-v`, apaga também o banco local.

## Testes

Você precisa do Node 24.

```sh
npm ci
npm test
npm run typecheck
npm run build
```

Para ver o que o coletor encontra, sem enviar nada à API:

```sh
npm start -w @fui-chamado/collector -- --only ufmg --dry-run
```

## Pastas

| Pasta | Conteúdo |
|---|---|
| `apps/api` | API, fila de e-mails e banco |
| `apps/collector` | leitura das páginas e dos PDFs |
| `apps/web` | site em Astro |
| `packages/shared` | formatos de dados comuns às partes |
| `infra/cloudflare` | produção |
| `infra/aws` | demonstração temporária em uma EC2 |
| `docs` | [contratos](docs/CONTRATOS.md), [arquitetura](docs/ARQUITETURA.md) e [operação](docs/OPERACAO.md) |

## Limites conhecidos

- Só cinco universidades. Se uma mudar o próprio site, a coleta dela pode parar até alguém corrigir.
- Até 80 inscritos ativos e 100 e-mails por dia. Quem passa disso entra na lista de espera.
- Uma mudança de prazo atualiza o site, mas não gera novo e-mail.
- Prazos lidos com pouca certeza dependem de revisão manual.
- O PDF original contém nomes de candidatos. Fica em área privada por 30 dias e não é publicado.

## Publicação

- Produção: [infra/cloudflare/README.md](infra/cloudflare/README.md)
- Demonstração na AWS: [infra/aws/README.md](infra/aws/README.md)
