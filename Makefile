.PHONY: help
help: ## Liste les cibles
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(firstword $(MAKEFILE_LIST)) | awk 'BEGIN {FS = ":.*?## "}; {printf "%-20s %s\n", $$1, $$2}'

# ---------------------------------------------------------------------------
# Livrer : le merge ne déploie rien ; le tag vX.Y.Z posé ici déclenche deploy.yml.
#   make release (patch) · make release-minor · make release-major
# ---------------------------------------------------------------------------
RELEASE_BRANCH := main
RELEASE_WORKFLOW := deploy.yml

.PHONY: release release-patch release-minor release-major
release: release-patch ## Livre : tag vX.Y.Z patch → déploiement (release-minor, release-major)

release-patch release-minor release-major: release-%:
	@BUMP=$*; MAIN=$(RELEASE_BRANCH); \
	command -v gh >/dev/null 2>&1 || { echo "✗ gh CLI requis (brew install gh)."; exit 1; }; \
	echo "→ Fetch tags & branches…"; \
	git fetch --prune --tags --quiet origin || { echo "✗ git fetch a échoué."; exit 1; }; \
	if [ -n "$$(git status --porcelain)" ]; then \
		echo "✗ Working tree non propre — commit/stash d'abord."; exit 1; \
	fi; \
	BRANCH=$$(git rev-parse --abbrev-ref HEAD); \
	if [ "$$BRANCH" != "$$MAIN" ]; then \
		echo "✗ Tu es sur '$$BRANCH'. Une release se tag depuis $$MAIN."; exit 1; \
	fi; \
	if [ "$$(git rev-parse @)" != "$$(git rev-parse origin/$$MAIN)" ]; then \
		echo "✗ $$MAIN local ≠ origin/$$MAIN — pull/push d'abord (la release refuse les tags hors $$MAIN)."; exit 1; \
	fi; \
	LAST=$$(git tag --list 'v[0-9]*' --sort=-v:refname | head -n1); \
	if [ -z "$$LAST" ]; then BASE=0.0.0; LAST_LABEL="(aucun)"; RANGE=HEAD; else BASE=$${LAST#v}; LAST_LABEL=$$LAST; RANGE="$$LAST..HEAD"; fi; \
	MAJOR=$$(echo $$BASE | cut -d. -f1); MINOR=$$(echo $$BASE | cut -d. -f2); PATCH=$$(echo $$BASE | cut -d. -f3); \
	case "$$BUMP" in \
		major) MAJOR=$$((MAJOR+1)); MINOR=0; PATCH=0;; \
		minor) MINOR=$$((MINOR+1)); PATCH=0;; \
		patch) PATCH=$$((PATCH+1));; \
		*) echo "✗ Usage : make release[-minor|-major]"; exit 1;; \
	esac; \
	NEW="v$$MAJOR.$$MINOR.$$PATCH"; \
	if git rev-parse -q --verify "refs/tags/$$NEW" >/dev/null; then echo "✗ Le tag $$NEW existe déjà en local."; exit 1; fi; \
	if git ls-remote --tags --exit-code origin "refs/tags/$$NEW" >/dev/null 2>&1; then echo "✗ Le tag $$NEW existe déjà sur origin."; exit 1; fi; \
	COUNT=$$(git log --no-merges --oneline $$RANGE | wc -l | tr -d ' '); \
	if [ "$$COUNT" = "0" ]; then echo "✗ Aucun commit depuis $$LAST_LABEL — rien à livrer."; exit 1; fi; \
	echo ""; echo "  $$LAST_LABEL → $$NEW   ($$BUMP, $$COUNT commits)"; echo ""; \
	git log --no-merges --pretty='    %s' $$RANGE; echo ""; \
	printf "→ Créer et pousser le tag %s ? Cela DÉCLENCHE LE DÉPLOIEMENT DE L'API ANONDOCS EN PRODUCTION. [y/N] " "$$NEW"; \
	read ANS; \
	case "$$ANS" in y|Y|yes|YES) ;; *) echo "Annulé."; exit 1;; esac; \
	git tag -a "$$NEW" -m "Release $$NEW"; \
	if ! git push --no-verify origin "$$NEW"; then \
		echo "✗ Push du tag $$NEW échoué — rollback du tag local."; git tag -d "$$NEW" >/dev/null; exit 1; \
	fi; \
	echo "✓ $$NEW poussé → $(RELEASE_WORKFLOW)."; \
	sleep 8; \
	RUN=$$(gh run list --workflow "$(RELEASE_WORKFLOW)" --branch "$$NEW" --limit 1 --json databaseId -q '.[].databaseId'); \
	if [ -n "$$RUN" ]; then gh run watch "$$RUN" --exit-status; else echo "  Suivre : gh run list --workflow $(RELEASE_WORKFLOW)"; fi
