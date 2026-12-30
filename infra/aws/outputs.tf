output "instance_id" {
  description = "ID da máquina, usado nos comandos do Session Manager."
  value       = aws_instance.app.id
}

output "region" {
  description = "Região usada."
  value       = var.region
}

output "expires_on" {
  description = "Data combinada para rodar terraform destroy."
  value       = var.expires_on
}
