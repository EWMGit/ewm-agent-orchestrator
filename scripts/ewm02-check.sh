#!/bin/sh
set -eu
[ "$(hostname -s)" = ewm-server-02 ] || { echo 'Host diverso da ewm-server-02' >&2; exit 1; }
export LC_ALL=C
hostname
nproc
lscpu | grep 'Model name'
free -h
df -h /
if command -v lspci >/dev/null; then lspci | grep -Ei 'VGA|3D|Display' || true; fi
docker_local() { docker --host unix:///var/run/docker.sock "$@"; }
id=$(docker_local ps -q --filter name=ollama-qmrrdkwfi03byfvjpkkmq8cq)
[ -n "$id" ] && [ "$(echo "$id" | wc -l)" -eq 1 ] || exit 2
docker_local inspect --format 'Memory={{.HostConfig.Memory}} CPU={{.HostConfig.NanoCpus}}' "$id"
docker_local exec "$id" ollama --version
docker_local exec "$id" ollama list
docker_local exec "$id" ollama ps
