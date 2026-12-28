FROM ubuntu:24.04
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home nexai
COPY backend/target/release/api backend/target/release/gateway backend/target/release/monitor /usr/local/bin/
USER nexai
CMD ["api"]
