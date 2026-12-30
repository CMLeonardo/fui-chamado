terraform {
  required_version = ">= 1.9.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }

  # Estado local de propósito: a demonstração dura poucos dias.
  # Não apague o terraform.tfstate antes do destroy.
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Projeto  = var.project
      Ambiente = "demo"
      ExpiraEm = var.expires_on
      Gerencia = "terraform"
    }
  }
}
