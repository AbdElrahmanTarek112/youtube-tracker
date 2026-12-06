# YouTube Tracker

A personal YouTube video database with tags, search, favorites and watched tracking.
Data is kept in your browser (localStorage) and, if you sign in, synced to Supabase
so it follows you across devices.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:8000 (not needed once deployed; see below).

## Cloud sync setup (Supabase, free)

1. Create a project at https://supabase.com.
2. Dashboard -> SQL Editor -> paste `supabase/schema.sql` -> Run.
3. Dashboard -> Project Settings -> API: copy the **Project URL** and the **anon public** key
   into `js/config.js`. (Never use the `service_role` key.)
4. Dashboard -> Authentication -> URL Configuration: set **Site URL** to your deployed link.
   For personal use you can turn off "Confirm email" under Authentication -> Providers -> Email.
5. Open the site, click **Sign in**, create an account. Your existing local data is uploaded on first sign-in.

Row-level security (in `schema.sql`) means each account can only read and write its own row.

## Deploy (GitHub Pages)

Repo -> Settings -> Pages -> Deploy from branch -> `main` / root.
