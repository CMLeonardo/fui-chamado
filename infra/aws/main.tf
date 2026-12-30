data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

resource "aws_instance" "app" {
  ami                         = data.aws_ssm_parameter.al2023.insecure_value
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.app.id]
  iam_instance_profile        = aws_iam_instance_profile.instance.name
  associate_public_ip_address = true # só para saída: evita pagar NAT Gateway

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    repository_url    = var.repository_url
    repository_commit = var.repository_commit
  })
  user_data_replace_on_change = true

  # T3 e T8i nascem no modo "unlimited", que pode cobrar CPU excedente.
  dynamic "credit_specification" {
    for_each = startswith(var.instance_type, "t") ? [1] : []
    content {
      cpu_credits = "standard"
    }
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1 # contêineres não alcançam as credenciais da máquina
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.root_volume_gb
    encrypted             = true
    delete_on_termination = true
  }

  tags = { Name = var.project }

  # Uma AMI nova não deve recriar a máquina no meio da demonstração.
  lifecycle {
    ignore_changes = [ami]
  }

  # O user_data precisa de internet; o agente do SSM precisa da permissão.
  depends_on = [
    aws_route_table_association.public,
    aws_vpc_security_group_egress_rule.https,
    aws_iam_role_policy.session_manager,
  ]
}
