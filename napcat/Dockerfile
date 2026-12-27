ARG NAPCAT_IMAGE=mlikiowa/napcat-docker:v4.18.19
FROM ${NAPCAT_IMAGE}

COPY napcat/plugins/qq-miniapp-openauth /opt/farm-helper/qq-miniapp-openauth
COPY napcat/docker-entrypoint.sh /usr/local/bin/farm-helper-napcat-entrypoint

RUN sed -i 's/\r$//' /usr/local/bin/farm-helper-napcat-entrypoint \
    && chmod +x /usr/local/bin/farm-helper-napcat-entrypoint

ENTRYPOINT ["/usr/local/bin/farm-helper-napcat-entrypoint"]
