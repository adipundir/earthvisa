# Deploying Earth Visa

Earth Visa's supported runtime is Google Cloud. The former CloudFormation,
CodeBuild, ECS and CloudFront deployment files have been removed. Historical
records remain under `docs/`; they are not deployment instructions.

The build-only configuration is in `gcp/cloudbuild.yaml`. Infrastructure and
runtime requirements are documented in `gcp/README.md`. Neither file performs
DNS changes or deletes resources.

Before making Cloud Run public, provision the required GCP resources, restrict
Cloud Run ingress to `internal-and-cloud-load-balancing`, and run the repository
checks. Do not expose the default `run.app` origin as a substitute for the load
balancer because the application trusts load-balancer-injected IP and country
headers for abuse controls.
