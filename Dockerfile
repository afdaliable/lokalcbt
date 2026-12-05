ARG TARGETARCH
FROM scratch AS binary-amd64
COPY dist/lokalcbt-linux-x64 /lokalcbt
FROM scratch AS binary-arm64
COPY dist/lokalcbt-linux-arm64 /lokalcbt
FROM binary-${TARGETARCH} AS binary
FROM debian:bookworm-slim
COPY --from=binary /lokalcbt /usr/local/bin/lokalcbt
RUN groupadd --gid 10001 lokalcbt && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin lokalcbt \
    && install -d -m 0700 -o 10001 -g 10001 /data
USER 10001:10001
ENV LOKALCBT_DATA_DIR=/data
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/lokalcbt", "--no-browser"]
