# Deployment Guide

## Quick Start

### Development
```bash
cp .env.example .env
docker-compose up -d
```
- Web: http://localhost:5173 (Vite HMR)
- API: http://localhost:8080

### Production
```bash
# 1. Build web assets
cd web && npm run build && cd ..

# 2. Create Docker secret
echo "strong_password" | docker secret create postgres_password -

# 3. Configure
cp .env.prod.example .env.prod

# 4. Deploy
docker-compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod up -d
```

## Image Reference

| Image | Dockerfile | Use Case |
|-------|------------|----------|
| `ide-runtime-api` | `deployment/docker/Dockerfile.api` | Go API |
| `ide-runtime-worker` | `deployment/docker/Dockerfile.worker` | Rust sandbox |
| `ide-runtime-web-dev` | `deployment/docker/Dockerfile.web.dev` | Dev with HMR |
| `ide-runtime-web-prod` | `deployment/docker/Dockerfile.web.prod` | Standalone static server |
| `ide-runtime-nginx` | `deployment/nginx/Dockerfile.nginx` | Production reverse proxy |

## Networks
- `frontend`: web ↔ nginx ↔ api
- `backend` (internal): api ↔ postgres ↔ redis
- `worker` (internal): api ↔ worker only; the worker cannot reach postgres or redis

## Secrets
- `postgres_password` (external Docker secret) — prod only

## File Structure
```
deployment/
├── docker/
│   ├── Dockerfile.api
│   ├── Dockerfile.worker
│   ├── Dockerfile.web.dev      # Vite dev server with HMR
│   ├── Dockerfile.web.prod     # Standalone static file server
│   └── Dockerfile.e2e
├── nginx/
│   ├── Dockerfile.nginx        # Custom nginx with baked config
│   └── nginx.conf              # Reverse proxy configuration
├── README.md
└── k8s/                        # Future: Kubernetes manifests
```

## Development Workflow
1. Code changes in `web/` → hot reload on localhost:5173
2. API changes in `api/` → rebuild api image
3. Worker changes in `runtime/` → rebuild worker image
4. Proto changes in `proto/` → run `./scripts/gen-proto.sh` then rebuild api + worker

## Production Notes
- Nginx serves static files from `web/dist` (built via `npm run build`)
- API only accessible via nginx `/v1/` proxy (rate limited)
- Worker is isolated on the internal `worker` network with the API as its only peer
- All secrets via Docker secrets (not env files)
- TLS terminated at nginx (mount certs at `/etc/nginx/certs`)