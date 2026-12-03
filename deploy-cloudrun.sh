#!/usr/bin/env bash
# ==============================================================================
# NIDPIK Express Backend Cloud Run Deployment Script
# Target GCP Project: gen-lang-client-0205908126
# ==============================================================================

set -eo pipefail

PROJECT_ID="gen-lang-client-0205908126"
REGION="asia-southeast1"
SERVICE_NAME="nidpik-backend"

if [ -z "${ADMIN_OWNER_EMAIL}" ] || [ -z "${ADMIN_OWNER_PASSWORD}" ] || [ -z "${AUTH_SESSION_SECRET}" ]; then
  echo "ERROR: ADMIN_OWNER_EMAIL, ADMIN_OWNER_PASSWORD, and AUTH_SESSION_SECRET environment variables are required."
  exit 1
fi

echo "=========================================================="
echo " Deploying NIDPIK Express Backend to Cloud Run"
echo " Project:   ${PROJECT_ID}"
echo " Region:    ${REGION}"
echo " Service:   ${SERVICE_NAME}"
echo "=========================================================="

gcloud config set project "${PROJECT_ID}"

gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --set-env-vars "ADMIN_OWNER_EMAIL=${ADMIN_OWNER_EMAIL},ADMIN_OWNER_PASSWORD=${ADMIN_OWNER_PASSWORD},AUTH_SESSION_SECRET=${AUTH_SESSION_SECRET},NODE_ENV=production" \
  --port 8080

echo "----------------------------------------------------------"
echo " Deployment submission complete!"
SERVICE_URL=$(gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format 'value(status.url)')
echo " Service URL: ${SERVICE_URL}"
echo " Health Check Response:"
curl -s "${SERVICE_URL}/api/health"
echo "----------------------------------------------------------"
