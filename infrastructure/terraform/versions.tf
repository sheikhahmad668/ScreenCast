terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  # Configure remote state before first apply, for example:
  # backend "s3" { bucket = "my-tf-state" key = "screencast/prod.tfstate" region = "eu-west-1" dynamodb_table = "tf-locks" encrypt = true }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "screencast-global-pro", Environment = var.environment, ManagedBy = "terraform" } }
}

# CloudFront WAF ACLs and ACM certificates for CloudFront must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { Project = "screencast-global-pro", Environment = var.environment, ManagedBy = "terraform" } }
}
