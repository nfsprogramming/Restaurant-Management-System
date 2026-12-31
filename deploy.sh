#!/usr/bin/env bash
# Deployment Helper Script - Free Tier Deployment
# Usage: ./deploy.sh [vercel|render|all]

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"
BACKEND_DIR="$ROOT_DIR/backend"

echo "=== Restaurant Management System - Free Tier Deployment ==="
echo ""

deploy_vercel() {
    echo "📦 Deploying Frontend to Vercel..."
    cd "$FRONTEND_DIR"
    
    # Check if Vercel CLI is installed
    if ! command -v vercel &> /dev/null; then
        echo "Installing Vercel CLI..."
        npm i -g vercel@latest
    fi
    
    # Build locally first to verify
    echo "🔨 Building frontend..."
    npm run build
    
    # Deploy to Vercel
    echo "🚀 Deploying to Vercel..."
    vercel --prod
    
    echo "✅ Frontend deployed to Vercel"
    echo "   Set VITE_API_BASE_URL in Vercel Dashboard to your Render backend URL"
}

deploy_render() {
    echo "📦 Deploying Backend + Database to Render..."
    cd "$ROOT_DIR"
    
    echo "📋 Prerequisites:"
    echo "  1. Push this repo to GitHub"
    echo "  2. Connect repo in Render Dashboard → New → Blueprint"
    echo "  3. Set required secrets in Render Dashboard (Environment tab):"
    echo "     - JWT_SECRET: $(openssl rand -base64 48 2>/dev/null || echo 'openssl rand -base64 48')"
    echo "     - CORS_ORIGIN: https://your-frontend.vercel.app"
    echo ""
    echo "  4. First deploy will create PostgreSQL (free: 90 days) + Web Service"
    echo "  5. After first deploy, run migrations in Render Shell:"
    echo "     cd backend && npm run db:deploy"
    echo ""
    echo "📋 render.yaml is ready at project root"
}

deploy_all() {
    deploy_render
    echo ""
    deploy_vercel
}

case "${1:-all}" in
    vercel)
        deploy_vercel
        ;;
    render)
        deploy_render
        ;;
    all)
        deploy_all
        ;;
    *)
        echo "Usage: $0 [vercel|render|all]"
        exit 1
        ;;
esac

echo ""
echo "=== Free Tier Limits ==="
echo "Backend (Render): 750 hrs/month, sleeps after 15min inactivity"
echo "Database (Render): 90 days, 1GB, auto-deleted after expiry"
echo "Frontend (Vercel): Unlimited bandwidth, custom domains free"
echo ""
echo "⚠️  Database auto-deletes after 90 days — export data before expiry!"
echo "   Consider Supabase/Neon for longer free PostgreSQL retention."