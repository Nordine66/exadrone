#!/usr/bin/env bash
# À lancer UNE fois par Nordine (Terminal) : autorise le site Exadrone sur Vercel
# à générer les illustrations de Marco avec Vertex AI, SANS aucune clé.
# Vercel prouve son identité par un jeton OIDC ; Google le vérifie et prête
# les droits du compte de service « exadrone-vertex » (Vertex AI seulement).
# Projet : My First Project (project-094ca116-14a5-4088-a02), crédits GCP.
set -euo pipefail
P=project-094ca116-14a5-4088-a02
N=652879428970
TEAM=nordine66350-7726s-projects
SA=exadrone-vertex@$P.iam.gserviceaccount.com

gcloud services enable sts.googleapis.com iamcredentials.googleapis.com aiplatform.googleapis.com --project "$P"
gcloud iam service-accounts create exadrone-vertex --project "$P" --display-name="Exadrone (Vercel) - images Vertex" || true
gcloud projects add-iam-policy-binding "$P" --member="serviceAccount:$SA" --role=roles/aiplatform.user --condition=None --quiet >/dev/null
gcloud iam workload-identity-pools create vercel --project "$P" --location=global --display-name="Vercel" || true
gcloud iam workload-identity-pools providers create-oidc vercel --project "$P" --location=global \
  --workload-identity-pool=vercel \
  --issuer-uri="https://oidc.vercel.com/$TEAM" \
  --allowed-audiences="https://vercel.com/$TEAM" \
  --attribute-mapping="google.subject=assertion.sub" \
  --attribute-condition="assertion.sub == 'owner:$TEAM:project:exadrone:environment:production'" || true
gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$P" --role=roles/iam.workloadIdentityUser \
  --member="principal://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/vercel/subject/owner:$TEAM:project:exadrone:environment:production" >/dev/null
echo "Terminé : Marco pourra générer ses illustrations depuis le site en production."
