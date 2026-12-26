# k8s manifests — self-managed k3s on AWS EC2

This is a separate, independent deployment track from `compose.prod.yaml`
(the Oracle Cloud + Caddy track) and from the EC2 + pm2 + nginx production
box. Nothing here touches either of those. See `memory/project_deployment_tracks.md`
for the full picture of every deployment surface this repo has.

## What exists today

- A single-node k3s cluster on a dedicated EC2 instance (t4g.medium, arm64),
  in the same VPC as the RDS database and the existing EC2 prod box, but
  with its own security group and SSH key (`~/.ssh/rentspace-k3s-key.pem`).
- Three ECR repos (`rentspace-frontend`, `rentspace-backend`,
  `rentspace-chatbot`) in `eu-north-1`, pushed to automatically by
  `.github/workflows/ecr-push.yml` on every push to `aws-learning`.
- This cluster's `rentspace-secrets` Secret carries its **own**
  `JWT_SECRET`/`JWT_REFRESH_SECRET`, independent from the EC2 prod box's —
  deliberately, so the two stacks can run in parallel without sharing
  login sessions until a real cutover decision is made. It does share the
  same RDS `DATABASE_URL` (same data, both stacks read/write the same
  Postgres instance — that's what makes "parallel run, then cutover"
  possible without a data migration step).

## ECR image pulls

containerd (what k3s uses, not Docker) doesn't automatically use the EC2
instance's IAM role for ECR auth the way Docker's credential helper does —
without an explicit pull secret, every pod gets `ImagePullBackOff`. The
fix is a `kubernetes.io/dockerconfigjson` secret, created once with:

```
ECR_PW=$(aws ecr get-login-password --region eu-north-1)
kubectl --context rentspace-k3s create secret docker-registry ecr-pull-secret -n rentspace \
  --docker-server=895280308489.dkr.ecr.eu-north-1.amazonaws.com \
  --docker-username=AWS --docker-password="$ECR_PW"
```

ECR tokens expire after 12 hours, so this needs re-running periodically
until it's automated (e.g. a CronJob using the node's IAM role) — see
Known gaps below. Every Deployment/Job in this directory references it
via `imagePullSecrets`.

## Deploying (manual, by design)

CI (`ecr-push.yml`) builds and pushes fresh images to ECR automatically on
every push to `aws-learning`. It does **not** also deploy them to the
cluster — that step is manual for now, deliberately: automating it needs
either opening the node's SSH publicly (like the existing EC2 prod box
already does) or installing a self-hosted GitHub Actions runner on the
node (no new open ports, but the runner can execute arbitrary code from
any workflow that uses it). Both are real security-posture decisions, not
something to default into — revisit once closer to an actual cutover.

A `deploy` user already exists on the node (unprivileged, kubectl access
via the world-readable `/etc/rancher/k3s/k3s.yaml`, reachable only from
the admin IP currently) for whichever path gets chosen later.

To deploy a new image after CI pushes it:

```
kubectl --context rentspace-k3s set image deployment/api api=895280308489.dkr.ecr.eu-north-1.amazonaws.com/rentspace-backend:<sha> -n rentspace
kubectl --context rentspace-k3s set image deployment/web web=895280308489.dkr.ecr.eu-north-1.amazonaws.com/rentspace-frontend:<sha> -n rentspace
kubectl --context rentspace-k3s set image deployment/chatbot chatbot=895280308489.dkr.ecr.eu-north-1.amazonaws.com/rentspace-chatbot:<sha> -n rentspace
kubectl --context rentspace-k3s rollout status deployment/api -n rentspace
kubectl --context rentspace-k3s rollout status deployment/web -n rentspace
kubectl --context rentspace-k3s rollout status deployment/chatbot -n rentspace
```

## Applying changes (first-time setup, or a manifest/config change)

```
kubectl --context rentspace-k3s apply -f k8s/namespace.yaml
kubectl --context rentspace-k3s apply -f k8s/configmap.yaml
# Secret is NOT applied from secret.example.yaml — see that file's header
# for how the real one was created (kubectl create secret, not git).
kubectl --context rentspace-k3s delete job migrate -n rentspace --ignore-not-found
kubectl --context rentspace-k3s apply -f k8s/migrate-job.yaml
kubectl --context rentspace-k3s apply -f k8s/backend.yaml
kubectl --context rentspace-k3s apply -f k8s/chatbot.yaml
kubectl --context rentspace-k3s apply -f k8s/frontend.yaml
kubectl --context rentspace-k3s apply -f k8s/ingress.yaml
```

## Image tags

- `:latest` — most recent push to `aws-learning`.
- `:<short-sha>` — pinned to one commit, for rollback.
- `rentspace-backend:migrate` — the backend's `dev` build target (has the
  `prisma` CLI, which `runtime`/`:latest` deliberately excludes — see
  `urdu-rent-space-backend/Dockerfile`). Only the migrate Job uses this tag.

## Known gaps / next steps

- Deploy-to-cluster is manual (see above) — CI only builds/pushes images.
- `ecr-pull-secret` needs re-running every <12h until a refresh CronJob
  automates it (see "ECR image pulls" above).
- No TLS/domain yet (matches current EC2 prod — explicitly deferred).
- Security group currently restricts 80/443/6443/22 to one admin IP; widen
  deliberately when ready to actually expose this for real validation
  traffic or cutover.
- Single node, no HPA — fine for a learning/validation cluster at this
  traffic level.
