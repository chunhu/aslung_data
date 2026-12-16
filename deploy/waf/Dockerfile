# Official CRS 4.31.0 + Nginx/ModSecurity; fixed multi-architecture manifest.
FROM golang:1.27.5-alpine AS observer
WORKDIR /src
COPY observer/ ./
ENV CGO_ENABLED=0 GOMAXPROCS=1
RUN go test ./... && go build -trimpath -ldflags="-s -w" -o /waf-observer .

FROM owasp/modsecurity-crs:4.31.0-nginx-202612100312@sha256:74164b165d1e9002dfd6e9aa690906757519f345410850b0cdc6b2294a49b904
COPY --from=observer --chmod=0755 /waf-observer /usr/local/bin/waf-observer
COPY --chmod=0644 default.conf.template /etc/nginx/templates/conf.d/default.conf.template
COPY --chmod=0644 REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf /opt/owasp-crs/rules/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf
USER root
RUN mkdir -p /var/lib/aslung-waf /var/lib/aslung-waf-control && chown nginx:nginx /var/lib/aslung-waf /var/lib/aslung-waf-control && chmod 755 /var/lib/aslung-waf /var/lib/aslung-waf-control
# Verify access as the actual runtime user, even when the build context uses 0600.
USER nginx
RUN test -r /etc/nginx/templates/conf.d/default.conf.template && test -x /usr/local/bin/waf-observer
RUN test -r /opt/owasp-crs/rules/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf
ENV MODSEC_RULE_ENGINE=DetectionOnly \
    WAF_EVENTS_DIR=/var/lib/aslung-waf \
    WAF_CONTROL_DIR=/var/lib/aslung-waf-control \
    BLOCKING_PARANOIA=1 DETECTION_PARANOIA=1 \
    MODSEC_REQ_BODY_ACCESS=On MODSEC_REQ_BODY_LIMIT=13107200 \
    MODSEC_REQ_BODY_NOFILES_LIMIT=13107200 MODSEC_REQ_BODY_LIMIT_ACTION=ProcessPartial \
    MODSEC_RESP_BODY_ACCESS=Off MODSEC_UPLOAD_KEEP_FILES=Off \
    MODSEC_AUDIT_ENGINE=RelevantOnly MODSEC_AUDIT_LOG=/dev/stdout \
    MODSEC_AUDIT_LOG_FORMAT=JSON MODSEC_AUDIT_LOG_TYPE=Serial MODSEC_AUDIT_LOG_PARTS=ABHZ \
    MODSEC_DEBUG_LOGLEVEL=0 \
    NGINX_WORKER_PROCESSES=1 WORKER_CONNECTIONS=512 \
    RESOLVERS=127.0.0.11 RESOLVER_CONFIG="valid=5s ipv6=off"
# Filter BOTH stdout and stderr before Docker stores logs. Raw audit messages can
# contain matched password/token values even with request headers/body excluded.
HEALTHCHECK --interval=30s --timeout=6s --start-period=45s --retries=3 CMD ["/usr/local/bin/waf-observer", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/waf-observer", "/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
