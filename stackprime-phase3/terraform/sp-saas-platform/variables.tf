variable "do_token" {
  type      = string
  sensitive = true
}

variable "spaces_access_id" {
  type      = string
  sensitive = true
  default   = null # only needed when a Spaces bucket is created
}

variable "spaces_secret_key" {
  type      = string
  sensitive = true
  default   = null # only needed when a Spaces bucket is created
}

variable "environment" {
  type    = string
  default = "production"
}

variable "region" {
  type        = string
  description = "Droplet and Spaces region. Match the Phase 1 droplets (DigitalOcean has no African region)."
}

variable "domain" {
  type    = string
  default = "stackprimeconsulting.com.ng"
}

variable "ssh_key_name" {
  type        = string
  description = "Name of an SSH key already uploaded to the DigitalOcean account."
}

variable "deploy_public_key" {
  type        = string
  description = "Public key for the 'deploy' user that GitHub Actions uses over SSH."
}

variable "ssh_allowed_cidrs" {
  type        = list(string)
  description = "Who may reach port 22. Restrict where possible."
  default     = ["0.0.0.0/0", "::/0"]
}

# Upgrade path: change this to "s-1vcpu-2gb" (the 2 GB plan), apply, then raise the memory caps in deploy/.env.
variable "droplet_size" {
  type    = string
  default = "s-1vcpu-1gb"
}

# false keeps the disk at its original size so a resize can be reversed. Growing the disk is permanent.
variable "resize_disk" {
  type    = bool
  default = false
}

variable "swap_size" {
  type        = string
  description = "Swapfile size. The 1 GB plan has a 25 GB disk, so 2G is the default."
  default     = "2G"
}

variable "enable_droplet_backups" {
  type        = bool
  description = "Weekly DO droplet backups (about 20% of droplet cost). Nightly pg_dump to Spaces is the primary backup."
  default     = false
}

# A reserved IP is a static address created BEFORE the droplet, so the DNS record can be created and
# start propagating first. DigitalOcean charges nothing while it is assigned to a droplet, and about
# $5/month (billed hourly) only while it is unassigned. It also survives droplet rebuilds and resizes.
variable "use_reserved_ip" {
  type    = bool
  default = true
}

variable "create_app_dns_record" {
  type        = bool
  description = "Create the app. A record in DigitalOcean DNS. Only valid if the domain's nameservers are DigitalOcean's. StackPrime's are WhoGoHost's, so leave this false and add the record at WhoGoHost."
  default     = false
}

variable "artifacts_bucket_name" {
  type    = string
  default = "stackprime-saas-artifacts"
}

variable "backups_bucket_name" {
  type    = string
  default = "stackprime-saas-backups"
}

variable "backup_retention_days" {
  type    = number
  default = 30
}

variable "alert_email" {
  type        = string
  description = "Receives DO Monitoring alerts (memory, disk)."
  default     = "support@stackprimeconsulting.com.ng"
}

# Spaces (object storage) is a separate $5/month subscription. Neither bucket is needed to launch:
#  - artifacts: licensed installers, needed from step 5 (downloads) onward
#  - backups:   nightly database dumps; until it exists, use enable_droplet_backups instead
variable "create_artifacts_bucket" {
  type    = bool
  default = false
}

variable "create_backups_bucket" {
  type    = bool
  default = false
}
