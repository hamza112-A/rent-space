#!/bin/sh
# Must run before 20-envsubst-on-templates.sh (lexical order: 05 < 20).
# NGINX_ENVSUBST_OUTPUT_DIR is set to /tmp/conf.d (Dockerfile ENV) since the
# default /etc/nginx/conf.d is read-only; that directory has to exist first.
set -e
mkdir -p /tmp/conf.d
