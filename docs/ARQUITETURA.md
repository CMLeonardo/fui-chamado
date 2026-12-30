# Arquitetura e decisões

O desenho geral está no [README](../README.md). As rotas, regras e variáveis estão em [CONTRATOS.md](CONTRATOS.md).

## Como um aviso nasce

1. A cada 30 minutos, o Worker pede ao GitHub Actions para rodar a coleta.
2. O coletor visita as páginas oficiais, lê os PDFs e envia um relatório por universidade para a API.
3. A API compara com o que já conhece. Uma chamada nova cria envios pendentes para quem segue aquela universidade.
4. A cada 5 minutos, o Worker envia os e-mails pendentes, respeitando o limite diário.

## Decisões

### Sem login
A pessoa informa e-mail e universidades, confirma por um link e gerencia por outro.
- **Motivo:** sem senha, há menos dados para guardar e proteger.
- **Custo:** quem tiver o link de gestão pode alterar ou apagar o cadastro. Por isso ele não deve ser encaminhado.

### Não dizemos quem foi chamado
O site avisa que uma lista saiu. Nomes de candidatos não são extraídos nem indexados.
- **Exceção a conhecer:** o PDF original contém nomes. Ele fica em armazenamento privado por 30 dias, para conferência, e nenhuma rota o publica.
- **Motivo:** são dados pessoais, e um erro de leitura poderia fazer alguém perder a vaga.
- **Custo:** a pessoa ainda precisa abrir a lista oficial.

### Cloudflare para o site, GitHub Actions para a coleta
Worker, D1 e R2 atendem o site e os e-mails. A leitura de páginas e PDFs roda no GitHub Actions.
- **Motivo:** os dois têm uso gratuito, e ler PDF consome mais processamento do que convém a um Worker gratuito.
- **Por que o Worker dispara a coleta:** o agendamento do GitHub [pode atrasar ou ser descartado, e para após 60 dias sem atividade em repositório público](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
- **Reserva:** o próprio GitHub também agenda uma coleta por hora, caso o disparo do Worker falhe.
- **Custo:** dois serviços para acompanhar. Os logs do Actions são públicos, então não podem conter e-mail, token nem trecho de PDF.

### D1 e SQLite
Produção usa D1; Docker e AWS usam um arquivo SQLite. As migrações são as mesmas.
- **Motivo:** o volume é pequeno, e o mesmo SQL serve aos dois ambientes.
- **Custo:** há duas formas de acesso ao banco para testar.

### Token depois do `#`
Os links são `/confirmar#token=...` e `/gerenciar#token=...`.
- **Motivo:** o navegador não envia o que vem depois do `#` ao servidor, então o token não aparece em logs de acesso.
- **Complemento:** abrir o link não muda nada; é preciso clicar em um botão. Leitores de e-mail abrem links sozinhos.
- **Exceção:** o cancelamento em um clique do leitor de e-mail (RFC 8058) usa `?token=` em um `POST`.

### Linha de base
A primeira coleta com sucesso de cada universidade só grava o que já existe.
- **Motivo:** sem isso, a estreia de uma fonte avisaria sobre chamadas antigas.
- **Custo:** uma chamada publicada pouco antes da primeira coleta não gera aviso.

### Na dúvida, avisar sem afirmar a data
Prazo ausente ou de baixa confiança não segura o aviso. O e-mail sai com "confira no site oficial", e a chamada entra em revisão.
- **Motivo:** atrasar o aviso é pior do que enviá-lo sem data; informar uma data errada é pior do que os dois.

### Limites antes do crescimento
Até 80 inscritos ativos e 100 e-mails por dia; quem chega depois vai para a lista de espera.
- **Motivo:** o plano gratuito do Resend permite [100 e-mails por dia e 3.000 por mês](https://resend.com/docs/knowledge-base/account-quotas-and-limits).
- **Atenção:** 100 por dia durante o mês inteiro chega ao teto mensal. O código controla só o limite diário. Se o mensal acabar, os envios ficam na fila e são tentados de novo.

### AWS só para demonstração
Uma EC2 roda o mesmo Docker Compose por poucos dias, com dados fictícios e Mailpit, e depois é destruída.
- **Motivo:** mostrar rede, IAM, Terraform e controle de custo sem depender da AWS para manter o serviço no ar. O plano gratuito [termina em seis meses ou quando o crédito acaba](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html).
- **Fora de propósito:** RDS, balanceador, NAT Gateway e SES. Aumentariam custo e trabalho sem ajudar a demonstração.
- **Custo:** uma máquina só, sem alta disponibilidade. Não é modelo de produção.

Detalhes em [infra/aws](../infra/aws/README.md).
