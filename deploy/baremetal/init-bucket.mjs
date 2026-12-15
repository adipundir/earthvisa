// Creates the private document bucket on the bundled MinIO if it is missing.
// Idempotent. Run by deploy.sh inside the tools container:
//
//   docker compose run --rm tools node deploy/baremetal/init-bucket.mjs
//
// Talks to MinIO over the Docker network (S3_INTERNAL_ENDPOINT), not through the
// tunnel, so it works before Cloudflare is set up.
import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

const need = (name) => {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`${name} is not set`);
    process.exit(1);
  }
  return value;
};

const bucket = need("S3_BUCKET");
const s3 = new S3Client({
  endpoint: need("S3_INTERNAL_ENDPOINT"),
  region: process.env.S3_REGION?.trim() || "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId: need("S3_ACCESS_KEY_ID"), secretAccessKey: need("S3_SECRET_ACCESS_KEY") },
});

try {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  console.log(`bucket ${bucket}: exists`);
} catch (err) {
  if (err?.$metadata?.httpStatusCode !== 404) throw err;
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  console.log(`bucket ${bucket}: created (private)`);
}
