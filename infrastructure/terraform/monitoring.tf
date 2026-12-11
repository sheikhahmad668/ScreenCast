resource "aws_sns_topic" "alarms" {
  name_prefix       = "${local.tag}-alarms-"
  kms_master_key_id = aws_kms_key.main.id
}
resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    api_5xx = {
      namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", threshold = 50, period = 300
      dims      = { LoadBalancer = aws_lb.main.arn_suffix, TargetGroup = aws_lb_target_group.api.arn_suffix }
      desc      = "API returned more than 50 server errors in 5 minutes"
    }
    api_unhealthy = {
      namespace = "AWS/ApplicationELB", metric = "UnHealthyHostCount", stat = "Maximum", threshold = 0, period = 60
      dims      = { LoadBalancer = aws_lb.main.arn_suffix, TargetGroup = aws_lb_target_group.api.arn_suffix }
      desc      = "At least one API task is failing health checks"
    }
    db_cpu = {
      namespace = "AWS/RDS", metric = "CPUUtilization", stat = "Average", threshold = 75, period = 300
      dims      = { DBInstanceIdentifier = aws_db_instance.main.identifier }
      desc      = "PostgreSQL CPU above 75% for 5 minutes"
    }
    db_connections = {
      namespace = "AWS/RDS", metric = "DatabaseConnections", stat = "Maximum", threshold = 800, period = 60
      dims      = { DBInstanceIdentifier = aws_db_instance.main.identifier }
      desc      = "PostgreSQL connections near max_connections (1000)"
    }
    db_free_storage = {
      namespace = "AWS/RDS", metric = "FreeStorageSpace", stat = "Minimum", threshold = 20000000000, period = 300, lower = true
      dims      = { DBInstanceIdentifier = aws_db_instance.main.identifier }
      desc      = "PostgreSQL free storage below 20 GB"
    }
    redis_cpu = {
      namespace = "AWS/ElastiCache", metric = "EngineCPUUtilization", stat = "Average", threshold = 70, period = 300
      dims      = { ReplicationGroupId = aws_elasticache_replication_group.main.id }
      desc      = "Redis engine CPU above 70% (fan-out pressure)"
    }
    api_cpu = {
      namespace = "AWS/ECS", metric = "CPUUtilization", stat = "Average", threshold = 80, period = 300
      dims      = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.api.name }
      desc      = "API service CPU above 80% (autoscaling at max?)"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "main" {
  for_each            = local.alarms
  alarm_name          = "${local.tag}-${each.key}"
  alarm_description   = each.value.desc
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.stat
  period              = each.value.period
  evaluation_periods  = 2
  threshold           = each.value.threshold
  comparison_operator = try(each.value.lower, false) ? "LessThanThreshold" : "GreaterThanThreshold"
  dimensions          = each.value.dims
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}
