# Nem toda zona oferece todo tipo de instância; escolhe uma que ofereça.
data "aws_ec2_instance_type_offerings" "selected" {
  location_type = "availability-zone"

  filter {
    name   = "instance-type"
    values = [var.instance_type]
  }
}

resource "aws_vpc" "demo" {
  cidr_block           = "10.20.0.0/24"
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = var.project }
}

resource "aws_internet_gateway" "demo" {
  vpc_id = aws_vpc.demo.id

  tags = { Name = var.project }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.demo.id
  cidr_block              = "10.20.0.0/26"
  availability_zone       = sort(data.aws_ec2_instance_type_offerings.selected.locations)[0]
  map_public_ip_on_launch = false

  tags = { Name = "${var.project}-publica" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.demo.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.demo.id
  }

  tags = { Name = "${var.project}-publica" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# Esvazia o grupo padrão da VPC, que ninguém deve usar.
resource "aws_default_security_group" "unused" {
  vpc_id = aws_vpc.demo.id

  tags = { Name = "${var.project}-padrao-sem-uso" }
}

# Sem regra de entrada: o acesso é pelo Session Manager, que parte da máquina.
resource "aws_security_group" "app" {
  name        = "${var.project}-app"
  description = "Demo sem portas de entrada"
  vpc_id      = aws_vpc.demo.id

  tags = { Name = "${var.project}-app" }
}

resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.app.id
  description       = "SSM, Git, pacotes e imagens"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
