# Demonstração na AWS

Uma EC2 temporária que roda o Docker Compose do projeto com dados fictícios. Serve só para documentar o portfólio: **use por poucos dias e destrua**. A produção fica na [Cloudflare](../cloudflare/README.md).

```mermaid
flowchart LR
  V["Seu computador"] -->|túnel| S["Session Manager"]
  subgraph VPC["VPC, sub-rede pública"]
    EC2["EC2<br/>site e API + Mailpit"]
  end
  EC2 -->|só saída 443| S
  EC2 -->|só saída 443| G["GitHub, Docker Hub, npm"]
```

- Nenhuma porta de entrada. O acesso é por túnel do Session Manager.
- O IP público serve só para saída e evita um NAT Gateway.
- Disco criptografado, IMDSv2 obrigatório e permissão mínima para o Session Manager.
- Os segredos são gerados na máquina e não passam pelo Terraform.
- O Turnstile usa as [chaves públicas de teste](https://developers.cloudflare.com/turnstile/troubleshooting/testing/), que sempre aprovam. **Nunca use em produção.**

## Quanto custa

Valores de us-east-1, conferidos em 30/12/2026. Confira de novo antes de criar.

| Item | Preço | Fonte |
|---|---|---|
| EC2 `t3.small`, Linux | US$ 0,0208/h | [preços da EC2](https://aws.amazon.com/ec2/pricing/on-demand/) |
| IPv4 público | US$ 0,005/h | [preços da VPC](https://aws.amazon.com/vpc/pricing/) |
| Disco gp3 de 20 GB | **a conferir** para a sua região | [preços do EBS](https://aws.amazon.com/ebs/pricing/) |
| Session Manager em EC2 | sem custo extra | [preços do Systems Manager](https://aws.amazon.com/systems-manager/pricing/) |
| Alertas do Budgets | sem custo | [preços do Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) |

Máquina e IP somam cerca de **US$ 0,62 por dia**, mais disco, eventual tráfego e impostos.

No [plano gratuito](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html), isso sai do crédito:

- São US$ 100 ao criar a conta e até US$ 100 por atividades.
- O plano dura 6 meses ou até o crédito acabar, o que vier primeiro. Depois **a conta fecha**; há 90 dias para passar ao plano pago antes da exclusão definitiva.
- Entrar em uma organização do AWS Organizations muda a conta para o plano pago automaticamente.
- A `t3.small` está na [lista de tipos elegíveis](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html).

O orçamento criado aqui **avisa, mas não bloqueia gastos**, e os dados podem [demorar de 8 a 12 horas](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html). Ele soma a conta inteira, antes dos créditos.

## Antes de começar

- Terraform 1.9 ou mais novo, AWS CLI v2 e o [plugin do Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html).
- Um usuário da AWS que não seja o root, com MFA. Confira com `aws sts get-caller-identity`.
- O repositório público no GitHub, com o commit já enviado.

## 1. Criar

Na pasta `infra/aws`:

```sh
cp terraform.tfvars.example terraform.tfvars   # preencha
git rev-parse HEAD                             # valor de repository_commit
terraform init
terraform apply
```

O `apply` mostra o plano e pede confirmação. Leia antes de responder `yes`: não deve haver RDS, balanceador, NAT Gateway nem regra de entrada.

O `terraform.tfstate` fica no seu computador e contém o e-mail do orçamento. Não o envie ao Git e **não o apague antes do `destroy`**.

## 2. Acessar

A máquina ainda instala o Docker e compila o projeto depois do `apply`. Para acompanhar:

```sh
aws ssm start-session --region us-east-1 --target ID-DA-INSTANCIA
```

O ID sai de `terraform output instance_id`. Dentro da máquina:

```sh
cloud-init status --wait
sudo tail -n 30 /var/log/cloud-init-output.log
cd /opt/fui-chamado && sudo docker compose ps
```

O log deve terminar com `demonstração pronta`. No seu computador, abra um túnel em cada terminal:

```sh
aws ssm start-session --region us-east-1 --target ID-DA-INSTANCIA --document-name AWS-StartPortForwardingSession --parameters "portNumber=8787,localPortNumber=8787"
aws ssm start-session --region us-east-1 --target ID-DA-INSTANCIA --document-name AWS-StartPortForwardingSession --parameters "portNumber=8025,localPortNumber=8025"
```

- Site: http://localhost:8787
- E-mails: http://localhost:8025

Use exatamente essas portas, pois os links dos e-mails apontam para `localhost:8787`. Pare antes o Compose local, se estiver rodando.

## 3. Demonstrar

1. Cadastre `aluna@example.com` para a UFMG no site.
2. Abra a confirmação no Mailpit e confirme.
3. Na máquina, envie uma chamada fictícia:
   ```sh
   sudo bash /opt/fui-chamado/infra/aws/dados-ficticios.sh
   ```
4. Em alguns segundos, o aviso aparece no Mailpit.

Não rode o coletor aqui: ele acessaria os sites reais.

## 4. Guardar evidências

- Resumo do `terraform plan` e do `apply`.
- Grupo de segurança sem regras de entrada, disco criptografado e IMDSv2 como obrigatório.
- `docker compose ps`, o site e o aviso no Mailpit.
- Orçamento e tags, com a data de expiração.
- Resumo do `terraform destroy` e as conferências do passo 6.

Antes de publicar, esconda número da conta, ARNs, seu e-mail, IP e IDs. Nunca mostre o `.env`, o `terraform.tfstate` nem links com token.

## 5. Destruir

A tag `ExpiraEm` é só um lembrete: **nada é desligado sozinho**. Parar a máquina também não basta, porque o disco continua cobrando.

```sh
terraform destroy
terraform state list   # não deve listar nada
```

O orçamento também é removido. Se quiser manter um alerta na conta, crie outro pelo console.

## 6. Conferir que nada ficou ligado

```sh
aws ec2 describe-instances --region us-east-1 --filters "Name=tag:Projeto,Values=fui-chamado-demo" --query "Reservations[].Instances[].[InstanceId,State.Name]" --output table
aws ec2 describe-volumes --region us-east-1 --query "Volumes[].[VolumeId,State,Size]" --output table
aws ec2 describe-addresses --region us-east-1 --query "Addresses[].PublicIp" --output table
aws ec2 describe-snapshots --region us-east-1 --owner-ids self --query "Snapshots[].SnapshotId" --output table
aws ec2 describe-nat-gateways --region us-east-1 --query "NatGateways[].[NatGatewayId,State]" --output table
aws ec2 describe-vpcs --region us-east-1 --filters "Name=tag:Projeto,Values=fui-chamado-demo" --query "Vpcs[].VpcId" --output table
```

- A instância pode aparecer como `terminated` por um tempo. Isso não cobra.
- As outras listas devem vir vazias, a menos que você tenha outros recursos na conta.
- Se mudou `region` ou `project`, ajuste os comandos.
- Volte ao painel de custos um ou dois dias depois: a cobrança aparece com atraso.

## Se algo falhar

| Sintoma | O que ver |
|---|---|
| `TargetNotConnected` | Espere alguns minutos. Se continuar, a máquina pode estar sem internet. |
| Log parou no `git fetch` | Repositório privado, URL errada ou commit não enviado. |
| Log parou na compilação | Falta de memória ou erro no projeto: `sudo docker compose logs` em `/opt/fui-chamado`. |

O script de instalação roda só no primeiro boot. Mudar `repository_commit` recria a máquina e apaga os dados da demonstração.
