# Déploiement sur core

Un merge construit et teste l'image sans rien livrer. Le tag `vX.Y.Z` posé par
`make release` livre sur l'ancien VPS (`deploy-legacy.yml`) tant que
`CORE_DEPLOY_ENABLED` ne vaut pas `true`, puis sur `212.132.108.151`.

Le Compose `docker-compose.core.yml` et `deploy/core/infra` sont dédiés au serveur
partagé. `docker-compose.prod.yml` reste celui de l'ancien VPS. Le bootstrap
installé sur core utilise le Compose core copié en `docker-compose.prod.yml`.

Procédure, secrets et limites : [aist-infra / CORE-MIGRATION.md](https://github.com/AI-SmartTalk/aist-infra/blob/main/CORE-MIGRATION.md).

Les fichiers `deploy/core/infra` et les workflows de déploiement/vérification sont
générés par `aist-infra/scripts/sync-app-deploy.py` ; modifier leur source dans
le dépôt infra puis régénérer les trois applications.
