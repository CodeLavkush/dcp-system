#!/bin/sh
set -eu

OUT_FILE="/etc/nginx/conf.d/trusted-proxies.inc"
RAW_CIDRS="${NGINX_TRUSTED_PROXY_CIDRS:-}"

cat > "$OUT_FILE" <<'EOF'
# Trusted reverse-proxy CIDRs generated from NGINX_TRUSTED_PROXY_CIDRS
EOF

if [ -n "$RAW_CIDRS" ]; then
  OLD_IFS="$IFS"
  IFS=', '
  for entry in $RAW_CIDRS; do
    [ -z "$entry" ] && continue
    case "$entry" in
      *[!0-9a-fA-F:./]*)
        echo "Skipping invalid NGINX_TRUSTED_PROXY_CIDRS entry: $entry" >&2
        ;;
      *)
        printf '%s 1;\n' "$entry" >> "$OUT_FILE"
        ;;
    esac
  done
  IFS="$OLD_IFS"
fi
