output "public_ip" {
  value       = local.public_ip
  description = "The address app.<domain> points to (the reserved IP when enabled). Use this for SAAS_HOST and SSH."
}

output "dns_record_to_create_at_registrar" {
  value       = "A record: name=app, value=${local.public_ip}, TTL=300 (create it in the WhoGoHost DNS zone for ${var.domain})"
  description = "Only needed while create_app_dns_record is false."
}

output "droplet_ipv4" {
  value       = digitalocean_droplet.saas.ipv4_address
  description = "Point app.<domain> here (or update the existing Phase 1 record)."
}

output "artifacts_bucket" {
  value = one(digitalocean_spaces_bucket.artifacts[*].name)
}

output "backups_bucket" {
  value = one(digitalocean_spaces_bucket.backups[*].name)
}
