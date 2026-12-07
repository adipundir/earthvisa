# Deploying Earth Visa

Earth Visa runs on Cloud Run behind an edge: Cloudflare with the Worker in
`cloudflare/` (recommended, about $0/month), or Google's external Application
Load Balancer (+$18.25/month). The former CloudFormation, CodeBuild, ECS and
CloudFront deployment files have been removed; historical records remain under
`docs/` and are not deployment instructions.

Build, deploy, edge setup and cost guardrails: `gcp/README.md`. The build-only
configuration is `gcp/cloudbuild.yaml`. None of these files change DNS or
delete resources.

Cloud Run is only ever public behind one of the two edges. With Cloudflare,
run.app accepts requests but trusts client IP and country headers only when they
carry the Worker's `EDGE_SHARED_SECRET`, and sends everything else to
https://earthvisa.in. With the load balancer, ingress is restricted to
`internal-and-cloud-load-balancing` and `GCP_TRUST_LOAD_BALANCER_HEADERS=1`.
