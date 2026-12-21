#!/bin/bash
# Oracle 호스트 /opt/lte-relay/run.sh 와 동일 규격.
# OCI VCN이 TCP 1935·UDP 8890을 막을 때 공개 RTMP는 5678로도 노출합니다.
set -euo pipefail
IMG="${IMG:-bluenviron/mediamtx:latest}"
sudo docker rm -f lte-relay 2>/dev/null || true
sudo docker run -d --name lte-relay --restart always \
  -p 1935:1935 \
  -p 5678:1935 \
  -p 8554:8554 \
  -p 8890:8890/udp \
  -v /opt/lte-relay/mediamtx.yml:/mediamtx.yml \
  "$IMG"
sudo docker ps --filter name=lte-relay
