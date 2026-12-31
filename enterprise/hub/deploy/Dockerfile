# zeta-hub image. Build context is the repository root:
#   docker build -f enterprise/hub/deploy/Dockerfile -t zeta-hub:dev .
#
# The hub is a separate release line; it is never part of the zeta/pi image.
FROM golang:1.26.8-alpine AS build
WORKDIR /src
COPY enterprise/hub/go.mod enterprise/hub/go.sum ./
RUN go mod download
COPY enterprise/hub/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/zeta-hub ./cmd/zeta-hub

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/zeta-hub /usr/local/bin/zeta-hub
COPY enterprise/hub/LICENSE THIRD-PARTY-NOTICES.txt /usr/share/doc/zeta-hub/
USER nonroot:nonroot
ENTRYPOINT ["/usr/local/bin/zeta-hub"]
CMD ["serve", "--config", "/etc/zeta-hub/config.yml"]
