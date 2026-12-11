# ── Secrets (generated here, stored in Secrets Manager, injected into tasks; never in images) ──
resource "random_password" "db" {
  length  = 40
  special = false
}
resource "random_password" "jwt" {
  length  = 64
  special = false
}
resource "random_password" "pepper" {
  length  = 64
  special = false
}
resource "random_password" "mfa" {
  length  = 64
  special = false
}
resource "random_password" "metrics" {
  length  = 40
  special = false
}

resource "aws_kms_key" "main" {
  description         = "${local.tag} data encryption"
  enable_key_rotation = true
}

resource "aws_secretsmanager_secret" "app" {
  name_prefix = "${local.tag}/app-"
  kms_key_id  = aws_kms_key.main.arn
}
resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL       = "postgresql://screencast:${random_password.db.result}@${aws_db_instance.main.address}:5432/screencast?sslmode=require"
    REDIS_URL          = "rediss://${aws_elasticache_replication_group.main.primary_endpoint_address}:6379"
    JWT_ACCESS_SECRET  = random_password.jwt.result
    TOKEN_PEPPER       = random_password.pepper.result
    MFA_ENCRYPTION_KEY = random_password.mfa.result
    METRICS_TOKEN      = random_password.metrics.result
  })
}

# ── PostgreSQL (Multi-AZ, encrypted, private) ──
resource "aws_db_subnet_group" "main" {
  name_prefix = "${local.tag}-"
  subnet_ids  = aws_subnet.private[*].id
}

resource "aws_db_parameter_group" "main" {
  name_prefix = "${local.tag}-pg16-"
  family      = "postgres16"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name         = "max_connections"
    value        = "1000"
    apply_method = "pending-reboot"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500"
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_db_instance" "main" {
  identifier_prefix            = "${local.tag}-"
  engine                       = "postgres"
  engine_version               = "16"
  instance_class               = var.db_instance_class
  allocated_storage            = var.db_allocated_storage
  max_allocated_storage        = var.db_allocated_storage * 5
  storage_type                 = "gp3"
  storage_encrypted            = true
  kms_key_id                   = aws_kms_key.main.arn
  db_name                      = "screencast"
  username                     = "screencast"
  password                     = random_password.db.result
  multi_az                     = true
  db_subnet_group_name         = aws_db_subnet_group.main.name
  parameter_group_name         = aws_db_parameter_group.main.name
  vpc_security_group_ids       = [aws_security_group.data.id]
  backup_retention_period      = 14
  deletion_protection          = true
  skip_final_snapshot          = false
  final_snapshot_identifier    = "${local.tag}-final"
  performance_insights_enabled = true
  auto_minor_version_upgrade   = true
  copy_tags_to_snapshot        = true
}

# ── Redis (Socket.IO adapter, device fan-out pub/sub). Primary + replica across AZs, TLS. ──
resource "aws_elasticache_subnet_group" "main" {
  name       = "${local.tag}-redis"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id       = "${local.tag}-redis"
  description                = "ScreenCast realtime fan-out"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true
  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.main.arn
  subnet_group_name          = aws_elasticache_subnet_group.main.name
  security_group_ids         = [aws_security_group.data.id]
  port                       = 6379
}
