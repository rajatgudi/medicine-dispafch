Nice — here’s a complete, copy-paste ready guide for a trunk-based Git + CI/CD workflow for your full-stack monorepo (
Website + Admin + API). I’ll give diagrams (Mermaid), concrete git commands, sample GitHub Actions YAMLs (
monorepo-aware, Turborepo/Yarn workspaces), deployment flow diagrams, Prisma migration steps, monorepo layout, and best
practices.

# Branching strategy (trunk-based + GitHub/GitLab Flow)

# Branching diagram

```mermaid
flowchart LR
  A[main (prod)] --- B[develop (integration)]
  B --- C(feature/*)
  B --- D(bugfix/*)
  A --- E(hotfix/*)
  C -->|PR -> develop| B
  D -->|PR -> develop| B
  E -->|PR -> main -> merge back to develop| A
  F[release/*] -->|deploy to staging| Staging
  Staging -->|UAT ok -> merge| A
```

## Rules / policy (enforceable)

* `main` = production-ready, protected, no direct pushes.
* `develop` = integration branch where features land after PR + checks.
* Feature and bug branches: `feature/<module>-<short-desc>`, `bugfix/<issue-id>-short`.
* Hotfix branches: `hotfix/<issue-id>-short` — created from `main`, deployed ASAP, then merged into `main` and
  `develop`.
* Release branches: `release/vX.Y.Z` for UAT/staging builds, created from `develop`.
* Enforce PRs with at least one reviewer, passing automated checks (lint, tests, build) before merge.
* Use signed commits (optional) and require linear history (rebase/squash).

# Sample Git workflow commands

Create feature:

```bash
# fetch and create branch from develop
git checkout develop
git pull origin develop
git checkout -b feature/payments-stripe
# work, commit
git add .
git commit -m "feat(payments): add stripe checkout"
git push -u origin feature/payments-stripe
# open PR: feature/payments-stripe -> develop (use PR template)
```

Bugfix:

```bash
git checkout develop
git pull origin develop
git checkout -b bugfix/123-cart-empty
# fix, commit, push
git push -u origin bugfix/123-cart-empty
# PR -> develop
```

Hotfix:

```bash
git checkout main
git pull origin main
git checkout -b hotfix/urgent-db-index
# fix, commit, push
git push -u origin hotfix/urgent-db-index
# PR -> main (fast review), after merge:
git checkout develop
git pull origin develop
git merge --no-ff main   # or cherry-pick the hotfix commit
git push origin develop
```

Release:

```bash
# create release branch
git checkout develop
git pull origin develop
git checkout -b release/v1.2.0
# bump package versions, update changelog
git commit -am "chore(release): prepare v1.2.0"
git push -u origin release/v1.2.0
# CI deploys release branch to Staging/UAT
# after QA:
git checkout main
git merge --no-ff release/v1.2.0
git tag -a v1.2.0 -m "Release v1.2.0"
git push origin main --tags
git checkout develop
git merge --no-ff main
git push origin develop
```

# Monorepo structure (recommended)

```
/repo-root
  /apps
    /website         # Next.js customer site
    /admin           # Next.js admin dashboard
    /api             # Node.js/Express + Prisma
  /packages
    /ui              # shared React components
    /config          # shared config (eslint, tsconfig)
    /ui-kit
    /lib              # shared utilities
  package.json
  turbo.json         # or nx.json
  pnpm-workspace.yaml / package.json (workspaces)
  .github/workflows
  prisma/
```

Use Yarn Workspaces or PNPM with Turborepo or Nx. I recommend Turborepo + Yarn/PNPM for simplicity with Next.js.

# Monorepo build & test approach

* Use Turborepo to run tasks with dependency graph awareness.
* Cache outputs (remote cache for CI) to speed up builds.
* Run tasks per package: `turbo run lint test build --filter=app/...`.
* CI runs lint/typecheck/test first in parallel across workspaces, then builds artifacts.
* E2E (Playwright/Cypress) run only against Staging environment (release branch).

# Security & quality gates

* PR checks required: lint, type-check, unit tests, build (for touched packages).
* Dependency scanning: GitHub Dependabot + Snyk or GitLab scanning pipeline.
* Secret scanning: GitHub secret scanning and pre-commit hooks (e.g., detect-secrets, git-secrets).
* Static analysis: ESLint + TypeScript strict mode + backend linting.
* Vulnerability gating: block merge if critical vulnerabilities found.
* Require codeowners review for critical modules.

# CI/CD — Github Actions examples

### 1) `ci.yml` — Lint, Typecheck, Unit Tests, Build (monorepo aware)

Save under `.github/workflows/ci.yml`

```yaml
name: CI

on:
  pull_request:
    branches: [ main, develop, 'release/*', 'hotfix/*' ]
  push:
    branches: [ develop, main, 'release/*', 'hotfix/*' ]

jobs:
  setup:
    runs-on: ubuntu-latest
    outputs:
      cache-hit: ${{ steps.cache.outputs.cache-hit }}
    steps:
      - name: Checkout
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Use Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 18
          cache: 'yarn'
      - name: Cache turbo & node_modules
        id: cache
        uses: actions/cache@v4
        with:
          path: |
            .turbo
            node_modules
            **/node_modules
          key: ${{ runner.os }}-turbo-${{ hashFiles('**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml') }}
          restore-keys: |
            ${{ runner.os }}-turbo-
      - name: Install dependencies
        run: yarn install --frozen-lockfile

  lint_and_test:
    needs: setup
    runs-on: ubuntu-latest
    strategy:
      matrix:
        package: [ website, admin, api ]
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: 18, cache: 'yarn' }
      - name: Install deps
        run: yarn install --frozen-lockfile
      - name: Run lint/typecheck/tests for ${{ matrix.package }}
        working-directory: ./apps/${{ matrix.package }}
        run: |
          yarn turbo run -w --filter=apps/${{ matrix.package }} lint
          yarn turbo run -w --filter=apps/${{ matrix.package }} typecheck
          yarn turbo run -w --filter=apps/${{ matrix.package }} test

  build:
    needs: lint_and_test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 18, cache: 'yarn' }
      - name: Install deps
        run: yarn install --frozen-lockfile
      - name: Turbo build (parallel)
        run: yarn turbo run build --concurrency=3
```

Notes:

* `turbo run build` will run builds respecting package dependency graph.
* Use remote caching (e.g., Turbo Cloud or self-hosted cache) for faster CI.

### 2) `deploy.yml` — deploy to environments (Dev/Stage/Prod)

```yaml
name: Deploy

on:
  push:
    branches:
      - develop
      - main
      - 'release/*'
      - 'hotfix/*'

jobs:
  prepare:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 18 }
      - run: yarn install --frozen-lockfile

  deploy_frontends:
    needs: prepare
    runs-on: ubuntu-latest
    strategy:
      matrix:
        app: [ website, admin ]
    steps:
      - uses: actions/checkout@v4
      - name: Build ${{ matrix.app }}
        working-directory: ./apps/${{ matrix.app }}
        run: yarn build
      - name: Deploy to Vercel (preview/staging/prod)
        if: github.ref == 'refs/heads/develop' || startsWith(github.ref, 'refs/heads/release/') || github.ref == 'refs/heads/main'
        uses: amondnet/vercel-action@v20
        with:
          vercel-token: ${{ secrets.VERCEL_TOKEN }}
          vercel-org-id: ${{ secrets.VERCEL_ORG_ID }}
          vercel-project-id: ${{ secrets[ format('VERCEL_PROJECT_ID_{0}', matrix.app) ] }}
          working-directory: ./apps/${{ matrix.app }}
          prod: ${{ github.ref == 'refs/heads/main' }}

  deploy_api:
    needs: prepare
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build Docker image
        run: |
          cd apps/api
          docker build -t myorg/api:${{ github.sha }} .
      - name: Push Docker image
        run: |
          echo ${{ secrets.DOCKER_PASSWORD }} | docker login -u ${{ secrets.DOCKER_USERNAME }} --password-stdin
          docker tag myorg/api:${{ github.sha }} myorg/api:latest
          docker push myorg/api:${{ github.sha }}
          docker push myorg/api:latest
      - name: Run DB migrations (only for deploy to staging/prod)
        if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release/')
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
        run: |
          # Example using Prisma
          cd apps/api
          npx prisma migrate deploy --preview-feature
      - name: Deploy to Infrastructure
        # example: AWS ECS, Kubernetes, Railway; adjust command as per platform
        run: |
          echo "Triggering deployment on chosen platform (ECS/K8s/Railway)"
```

Notes:

* Use `amondnet/vercel-action` to trigger Vercel deployments (or use Netlify/GitLab CI).
* For API, push Docker image to registry and trigger deploy (ECS/K8s/Railway).
* Run migrations **before** traffic is switched to new container.

# Database migrations (Prisma)

* Dev: `npx prisma migrate dev --name init` (local dev).
* CI/CD (staging/prod): `npx prisma migrate deploy` — run during deployment pipeline **before** switching traffic.
* Keep migration artifacts in repo (prisma/schema.prisma + migrations folder).
* Use `PR` step to run `prisma migrate status` in CI to detect drift.

# Feature branch preview deployments

* For frontend (website/admin): integrate Vercel/Netlify with GitHub — each PR gets an auto preview URL.
* For API previews: use ephemeral environments (e.g., deploy a temporary container on Railway, Render, or use ephemeral
  ECS tasks with a random subdomain). Alternatively:

    * Spin Docker on a short-lived Kubernetes namespace, or
    * Use GitHub Actions to deploy to a preview environment and expose preview URL in PR comments.

# Deployment flow diagram

```mermaid
flowchart LR
  PRs[PRs -> Dev branch] --> CI[CI: lint/test/build]
  CI --> DevDeploy[Deploy to Dev environment (auto)]
  ReleaseBranch[release/* branch] --> StagingCI[CI/CD -> Staging Deploy]
  StagingCI --> E2E[Test (Playwright/Cypress) against Staging]
  E2E --> QA[QA/UAT]
  QA --> Merge[Merge release/* -> main]
  Merge --> ProdCI[CI/CD -> Production Deploy]
  ProdCI --> Monitor[Monitoring + Rollback]
```

# Rollback & release strategy

* Tag Docker images with `git sha` and semantic tag `vX.Y.Z`.
* Use blue/green or canary deployments for API: create new target group / new service revision, run health checks,
  switch traffic after success.
* Keep last stable image tag for quick rollback: `docker pull myorg/api:previous` -> redeploy.
* For frontends on Vercel/Netlify: both platforms keep previous deployments so you can rollback via UI or API.

# End-to-end testing plan

* Run unit tests in PR.
* On `release/*` branch, after staging deploy run full E2E tests (Playwright/Cypress) against staging URL.
* Gate merging release branch into `main` on E2E success and QA signoff.

# Monorepo CI optimizations & caching

* Use Turborepo remote caching (or Nx distributed task execution).
* Cache node\_modules and package manager lockfiles.
* Use filtered tasks (`--filter`) to run only affected packages on PR to speed up checks: `turbo run test --filter=...`.
* Parallelize jobs in Actions with matrix as shown.

# Sample PR template (short)

```
## Summary
Describe feature/bug and reason.

## Type
- [ ] feature
- [ ] bugfix
- [ ] chore

## How to test
1. Checkout this branch
2. yarn install
3. yarn dev (or steps)

## Checklist
- [ ] Lint passes
- [ ] Unit tests pass
- [ ] E2E (if applicable)
- [ ] Security scan
```

# Best practices checklist (quick)

* Protect `main` & `develop` branches with required status checks and review.
* Small PRs (< 500 LOC) and feature flags for large changes.
* Use feature toggles (launchdarkly/unleash or simple env flags) for long-lived features.
* Keep infra as code (Terraform/CloudFormation/Helm).
* Centralize shared types and components under `/packages` to avoid duplication.
* Run dependency updates (Dependabot) and automated security scanning.
* Pre-commit hooks: `husky`, `lint-staged` to run format/lint on commit.
* Enforce strict tsconfig (`noImplicitAny`, `strict`), and server-side SAST for backend.

# Example: quick checklist for merging PR -> develop

1. Open PR with changelog.
2. Automated checks pass: lint, type-check, tests, build.
3. At least one code review approval by codeowner.
4. No critical vulnerabilities from dependency scan.
5. E2E not required for small fixes (optional).
6. Merge using squash or rebase policy (team decision).
7. CI auto-deploys `develop` to Dev environment.

---

If you want, I can:

* convert the above into ready-to-commit YAML files for your repo (I can generate `.github/workflows/ci.yml` and
  `deploy.yml` tuned for Vercel + AWS ECS or Railway),
* produce Turborepo `turbo.json`, workspace `package.json` config, and sample `Dockerfile` for the API,
* or create a short diagram/PNG of branching & deploy flows.

Which of those (YAML files, turbo.json + package.json, Dockerfile) would you like me to generate next?
