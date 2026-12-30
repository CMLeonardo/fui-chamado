output "d1_database_id" {
  description = "Copie para database_id no wrangler.jsonc."
  value       = cloudflare_d1_database.main.id
}

output "r2_bucket_name" {
  value = cloudflare_r2_bucket.documents.name
}

output "turnstile_site_key" {
  description = "Variável PUBLIC_TURNSTILE_SITE_KEY no GitHub."
  value       = cloudflare_turnstile_widget.signup.sitekey
}

output "turnstile_secret" {
  description = "Segredo TURNSTILE_SECRET do Worker."
  value       = cloudflare_turnstile_widget.signup.secret
  sensitive   = true
}
