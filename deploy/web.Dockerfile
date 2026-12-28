FROM nginx:1-alpine
ENV NGINX_ENVSUBST_FILTER=^GATEWAY_PUBLIC_URL$
ENV GATEWAY_PUBLIC_URL=
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY web/dist /usr/share/nginx/html
