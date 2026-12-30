variable "region" {
  description = "Região da AWS. Os preços citados no README são de us-east-1."
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "Nome usado nos recursos e na tag Projeto."
  type        = string
  default     = "fui-chamado-demo"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,30}$", var.project))
    error_message = "Use de 3 a 31 letras minúsculas, números ou hífens, começando por letra."
  }
}

variable "expires_on" {
  description = "Data combinada para destruir tudo (AAAA-MM-DD). É só uma tag: nada é desligado sozinho."
  type        = string

  validation {
    condition     = can(formatdate("YYYY-MM-DD", "${var.expires_on}T00:00:00Z"))
    error_message = "Use uma data válida no formato AAAA-MM-DD."
  }
}

variable "instance_type" {
  description = "Tipo x86_64 da EC2. A lista repete os tipos x86_64 elegíveis ao plano gratuito."
  type        = string
  default     = "t3.small"

  # Fonte, lida em 30/12/2026:
  # https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html
  validation {
    condition = contains([
      "t3.micro", "t3.small", "t8i.micro", "t8i.small", "c7i-flex.large", "m7i-flex.large",
    ], var.instance_type)
    error_message = "Use um tipo x86_64 elegível: t3.micro, t3.small, t8i.micro, t8i.small, c7i-flex.large ou m7i-flex.large."
  }
}

variable "root_volume_gb" {
  description = "Tamanho do disco gp3, em GB."
  type        = number
  default     = 20

  validation {
    condition     = var.root_volume_gb >= 12 && var.root_volume_gb <= 30
    error_message = "Use entre 12 e 30 GB."
  }
}

variable "repository_url" {
  description = "URL HTTPS de um repositório Git público, sem usuário nem token."
  type        = string

  validation {
    condition     = can(regex("^https://[A-Za-z0-9.-]+/[A-Za-z0-9._/-]+$", var.repository_url))
    error_message = "Use uma URL https:// pública, sem credenciais."
  }
}

variable "repository_commit" {
  description = "SHA completo (40 caracteres) do commit que será executado."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-f]{40}$", var.repository_commit))
    error_message = "Use o SHA completo do commit, com 40 caracteres."
  }
}

variable "budget_email" {
  description = "E-mail que recebe os alertas de custo. Fica no estado local do Terraform."
  type        = string

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$", var.budget_email))
    error_message = "Informe um e-mail válido."
  }
}

variable "budget_limit_usd" {
  description = "Limite mensal do orçamento, em dólares. O orçamento avisa, mas não bloqueia gastos."
  type        = number
  default     = 5

  validation {
    condition     = var.budget_limit_usd > 0
    error_message = "O limite deve ser maior que zero."
  }
}
