#!/bin/bash
# Deploy to Cloudflare Pages
# Uploads: git-tracked files + build artifacts (ekidata/, chika/)
set -e

DEPLOY_DIR=$(mktemp -d)
trap "rm -rf '$DEPLOY_DIR'" EXIT

echo "Copying git-tracked files..."
git ls-files | rsync -a --files-from=- . "$DEPLOY_DIR/"

# Allowlist: local build artifacts not in git
echo "Copying build artifacts (ekidata/, chika/)..."
rsync -a ekidata/ "$DEPLOY_DIR/ekidata/"
rsync -a chika/ "$DEPLOY_DIR/chika/"

echo "Deploying..."
~/.bun/bin/bunx wrangler pages deploy "$DEPLOY_DIR" --project-name transchrone

echo "Done."
