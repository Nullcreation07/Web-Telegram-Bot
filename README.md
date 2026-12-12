# TeleBot Live — Vercel + MongoDB logging

## 1. Create a MongoDB Atlas cluster (free M0)

1. Go to https://cloud.mongodb.com and create a free **M0** cluster.
2. Under **Database Access**, create a user with read/write access.
3. Under **Network Access**, add IP `0.0.0.0/0` (Vercel functions use dynamic IPs)[reference:2].
4. Copy your connection string — it looks like:
   `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`

## 2. Deploy to Vercel

```bash
# Install Vercel CLI if you haven't already
npm i -g vercel

# From the project root
vercel
