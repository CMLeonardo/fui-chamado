variable "account_id" {
  description = "ID da conta na Cloudflare."
  type        = string
}

variable "name" {
  description = "Nome do Worker, do banco e prefixo do bucket. Deve ser igual ao do wrangler.jsonc."
  type        = string
  default     = "fui-chamado"
}

variable "turnstile_domains" {
  description = "Domínios que podem exibir o Turnstile, por exemplo fui-chamado.SUBDOMINIO.workers.dev."
  type        = list(string)

  validation {
    condition     = length(var.turnstile_domains) > 0
    error_message = "Informe ao menos um domínio."
  }
}

variable "retention_days" {
  description = "Dias até apagar os PDFs (documents/) e as cópias do banco (backups/, com e-mails). A página de privacidade promete este prazo."
  type        = number
  default     = 30
}

variable "zone_id" {
  description = "Zona DNS do domínio próprio. Nulo enquanto o site usar workers.dev."
  type        = string
  default     = null
}

variable "worker_hostname" {
  description = "Endereço do site no domínio próprio. Só defina depois do primeiro wrangler deploy: o Worker precisa existir."
  type        = string
  default     = null

  validation {
    condition     = var.worker_hostname == null || var.zone_id != null
    error_message = "worker_hostname exige zone_id."
  }
}

variable "resend_records" {
  description = "Registros que o painel da Resend pede para verificar o domínio de envio."
  type = map(object({
    type     = string
    name     = string
    content  = string
    priority = optional(number)
  }))
  default = {}

  validation {
    condition     = length(var.resend_records) == 0 || var.zone_id != null
    error_message = "resend_records exige zone_id."
  }
}
