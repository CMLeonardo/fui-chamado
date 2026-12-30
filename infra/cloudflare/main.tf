# O Terraform cria os recursos que guardam dados e o DNS.
# O wrangler publica o Worker: código, site, bindings, variáveis, segredos e crons.

resource "cloudflare_d1_database" "main" {
  account_id            = var.account_id
  name                  = var.name
  primary_location_hint = "enam"

  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "documents" {
  account_id = var.account_id
  name       = "${var.name}-documents"
  location   = "enam"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket_lifecycle" "documents" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.documents.name

  rules = [
    {
      id         = "expirar-documents"
      enabled    = true
      conditions = { prefix = "documents/" }
      delete_objects_transition = {
        condition = {
          type    = "Age"
          max_age = var.retention_days * 86400
        }
      }
    },
    {
      id         = "expirar-backups"
      enabled    = true
      conditions = { prefix = "backups/" }
      delete_objects_transition = {
        condition = {
          type    = "Age"
          max_age = var.retention_days * 86400
        }
      }
    },
  ]
}

resource "cloudflare_turnstile_widget" "signup" {
  account_id = var.account_id
  name       = "${var.name}-cadastro"
  domains    = var.turnstile_domains
  mode       = "managed"
}

resource "cloudflare_workers_custom_domain" "site" {
  count = var.worker_hostname == null ? 0 : 1

  account_id = var.account_id
  zone_id    = var.zone_id
  hostname   = var.worker_hostname
  service    = var.name
}

resource "cloudflare_dns_record" "resend" {
  for_each = var.resend_records

  zone_id  = var.zone_id
  type     = each.value.type
  name     = each.value.name
  content  = each.value.type == "TXT" ? "\"${trim(each.value.content, "\"")}\"" : each.value.content
  priority = each.value.priority
  ttl      = 1
  proxied  = false
  comment  = "Resend"
}
