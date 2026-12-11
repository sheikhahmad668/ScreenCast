variable "region" {
  type    = string
  default = "eu-west-1"
}
variable "environment" {
  type    = string
  default = "prod"
}
variable "name" {
  type    = string
  default = "screencast"
}
variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}
variable "az_count" {
  type    = number
  default = 3
}

# Public hostnames. Certificates must be issued (and DNS validated) before apply.
variable "app_domain" {
  type        = string
  description = "Public hostname for the admin dashboard, API and player, e.g. screens.example.com"
}
variable "alb_certificate_arn" {
  type        = string
  description = "ACM certificate ARN in var.region covering app_domain (for the ALB origin)."
}
variable "cloudfront_certificate_arn" {
  type        = string
  description = "ACM certificate ARN in us-east-1 covering app_domain (for CloudFront)."
}

# Container images (pushed to the ECR repositories this module creates, or your own registry).
variable "api_image" {
  type        = string
  description = "Image for the API and worker, e.g. <account>.dkr.ecr.<region>.amazonaws.com/screencast-api:<git-sha>"
}
variable "admin_image" {
  type = string
}

# Capacity. The defaults are sized for the 100,000-screen target described in docs/RUNBOOK_100K.md,
# derived from measured single-instance figures. They are NOT validated at 100k until that runbook passes.
variable "api_min_tasks" {
  type    = number
  default = 4
}
variable "api_max_tasks" {
  type    = number
  default = 16
}
variable "api_cpu" {
  type    = number
  default = 2048
}
variable "api_memory" {
  type    = number
  default = 4096
}
variable "admin_tasks" {
  type    = number
  default = 2
}
variable "db_instance_class" {
  type    = string
  default = "db.r6g.2xlarge"
}
variable "db_allocated_storage" {
  type    = number
  default = 200
}
variable "db_pool_size_per_task" {
  type    = number
  default = 20
}
variable "redis_node_type" {
  type    = string
  default = "cache.r6g.large"
}
variable "alarm_email" {
  type    = string
  default = ""
}
variable "telemetry_retention_days" {
  type    = number
  default = 90
}
