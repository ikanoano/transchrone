#!/bin/bash
# Deploy to Cloudflare Pages
# Uploads: git-tracked files + build artifacts (ekidata/, chika/)
#
# Usage:
#   ./deploy.sh            -> production (transchrone.pages.dev)
#   ./deploy.sh preview    -> preview    (preview.transchrone.pages.dev)
#   ./deploy.sh <branch>   -> preview    (<branch>.transchrone.pages.dev)
set -e

# Load environment variables from .env if present
if [ -f .env ]; then
  set -a
  source .env
  set +a
fi

BRANCH="${1:-}"
DEPLOY_DIR=$(mktemp -d)
trap "rm -rf '$DEPLOY_DIR'" EXIT

echo "Copying git-tracked files..."
git ls-files | rsync -a --files-from=- . "$DEPLOY_DIR/"

# Allowlist: local build artifacts not in git
echo "Copying build artifacts (ekidata/, chika/)..."
rsync -a ekidata/ "$DEPLOY_DIR/ekidata/"
rsync -a chika/ "$DEPLOY_DIR/chika/"

echo "Deploying..."
BRANCH_OPT=""
if [ -n "$BRANCH" ]; then
  BRANCH_OPT="--branch $BRANCH"
fi
~/.bun/bin/bunx wrangler pages deploy "$DEPLOY_DIR" --project-name transchrone $BRANCH_OPT

echo "Done."
