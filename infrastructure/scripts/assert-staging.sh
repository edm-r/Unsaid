#!/usr/bin/env bash
# Sourced by deployment/test scripts; does not expose metadata credentials.
set -euo pipefail
[[ "$(uname -s)" == Linux ]] || { echo 'Run this script on the AWS staging server only.' >&2; exit 1; }
metadata_token=$(curl -fsS --connect-timeout 2 --max-time 4 -X PUT \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)
staging_instance=$(curl -fsS --connect-timeout 2 --max-time 4 \
  -H "X-aws-ec2-metadata-token: $metadata_token" \
  http://169.254.169.254/latest/meta-data/instance-id)
unset metadata_token
[[ "$staging_instance" == i-0d3fd959ec7d5adea ]] || { echo 'Refusing a host other than Unsaid V3 staging.' >&2; exit 1; }
