# Terraform: AWS production layout

Status: **`terraform validate` passes (aws provider 5.100, random 3.7). It has not been applied to any AWS account.** Review it with your cloud engineer and run it in a staging account first.

What it creates (region from `var.region`, 3 availability zones):

| Area | Resources |
|---|---|
| Network | VPC, public and private subnets, NAT gateway per AZ, security groups (ALB from CloudFront only; tasks from ALB only; data stores from tasks only) |
| Data | RDS PostgreSQL 16 Multi-AZ (encrypted with KMS, TLS forced, 14-day backups, deletion protection, Performance Insights); ElastiCache Redis primary + replica with automatic failover, TLS and encryption at rest |
| Secrets | Generated DB password, JWT secret, token pepper, MFA key and metrics token in Secrets Manager (KMS); injected into tasks, never in images |
| Compute | ECS Fargate cluster: `api` (autoscaling 4 to 16 tasks on CPU, slow scale-in), `worker` (2 tasks, lease-guarded), `admin`, and a one-off `migrate` task definition; ECR repositories with scan on push |
| Edge | ALB (idle timeout 120 s, sticky sessions for the polling fallback, origin secret header), CloudFront (admin, `/api`, `/realtime` WebSockets, `/player` from a private S3 bucket via OAC), WAF (auth rate limit + AWS managed rules) |
| Alarms | CloudWatch alarms on API 5xx and unhealthy hosts, RDS CPU/connections/storage, Redis CPU, API CPU, sent to SNS (optional email) |

## Use

```bash
cp terraform.tfvars.example terraform.tfvars   # fill in domain, certificates, images; do not commit
terraform init                                  # after configuring the S3 backend in versions.tf
terraform plan
terraform apply
```

Then: push images to the ECR repositories, run the `migrate` task, upload `apps/player-web/dist` to `s3://<player_bucket>/player/`, and point your DNS at `cloudfront_domain`.

You need: an AWS account, ACM certificates for your domain in your region **and** in us-east-1 (CloudFront), and a state bucket. Capacity defaults are starting points for the 100,000-screen target and must be confirmed with [docs/RUNBOOK_100K.md](../../docs/RUNBOOK_100K.md).
