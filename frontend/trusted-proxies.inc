# Populated at container startup from NGINX_TRUSTED_PROXY_CIDRS when behind an upstream reverse proxy / CDN.
# Default is empty so X-Forwarded-Proto and X-Forwarded-For from arbitrary direct clients are never trusted.
