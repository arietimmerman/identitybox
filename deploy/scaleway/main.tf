terraform {
  required_version = ">= 1.6"
  required_providers {
    scaleway = { source = "scaleway/scaleway", version = "~> 2.60" }
  }
  # Configure a durable, encrypted backend before applying; never lose the state.
}
provider "scaleway" {
  zone = "fr-par-1"
  region = "fr-par"
}
variable "ssh_public_key" { type = string }
resource "scaleway_account_ssh_key" "deploy" {
  name = "identitybox-deploy"
  public_key = var.ssh_public_key
}
resource "scaleway_instance_ip" "public" {}
resource "scaleway_instance_security_group" "web" {
  name = "identitybox"
  inbound_default_policy = "drop"
  outbound_default_policy = "accept"
  inbound_rule {
    action = "accept"
    protocol = "TCP"
    port = 22
    ip_range = "0.0.0.0/0"
  }
  inbound_rule {
    action = "accept"
    protocol = "TCP"
    port = 80
    ip_range = "0.0.0.0/0"
  }
  inbound_rule {
    action = "accept"
    protocol = "TCP"
    port = 443
    ip_range = "0.0.0.0/0"
  }
}
resource "scaleway_instance_server" "identitybox" {
  name = "identitybox"
  type = "DEV1-S"
  image = "ubuntu_noble"
  ip_id = scaleway_instance_ip.public.id
  security_group_id = scaleway_instance_security_group.web.id
  root_volume {
    size_in_gb = 20
    volume_type = "l_ssd"
    delete_on_termination = false
  }
  lifecycle { prevent_destroy = true }
  depends_on = [scaleway_account_ssh_key.deploy]
}
output "ipv4" { value = scaleway_instance_ip.public.address }
