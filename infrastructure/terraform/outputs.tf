output "cloudfront_domain" {
  value       = aws_cloudfront_distribution.main.domain_name
  description = "Point a CNAME/ALIAS for app_domain at this."
}
output "alb_dns_name" { value = aws_lb.main.dns_name }
output "ecr_api_repository" { value = aws_ecr_repository.api.repository_url }
output "ecr_admin_repository" { value = aws_ecr_repository.admin.repository_url }
output "player_bucket" {
  value       = aws_s3_bucket.player.id
  description = "Upload apps/player-web/dist to s3://<bucket>/player/"
}
output "app_secret_arn" { value = aws_secretsmanager_secret.app.arn }
output "ecs_cluster" { value = aws_ecs_cluster.main.name }
output "migrate_task_definition" { value = aws_ecs_task_definition.migrate.arn }
output "private_subnets" { value = aws_subnet.private[*].id }
output "app_security_group" { value = aws_security_group.app.id }
