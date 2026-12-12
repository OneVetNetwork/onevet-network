# OneVet Network

OneVet Network is our CS 370 project. It helps veterans find support programs, see recommendations based on their needs and location, and save programs to follow up on. Each provider decides who qualifies and handles applications on its own site.

[Open OneVet Network](https://www.onevetnetwork.org/)

## Run it locally

OneVet uses React, FastAPI, and Supabase PostgreSQL. To run your own copy, use a development Supabase project with the SQL files in `supabase/migrations/` applied in order. The optional seed in `supabase/seed.sql` contains sample directory listings and links to their sources.

From the repository root on Windows:

```powershell
py -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
Copy-Item backend\.env.example backend\.env
```

Fill in the development Supabase URL and publishable key in `backend/.env`. The file shows which other values are needed for saving recommendations or sending email. Keep any server keys out of the frontend and Git.

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload --port 8000
```

In a second terminal:

```powershell
cd frontend
npm.cmd ci
Copy-Item .env.example .env
```

Put the same public Supabase settings in `frontend/.env`, then run `npm.cmd run dev` and open the address it prints.

## Tests

From the repository root, after installing the dependencies above:

```powershell
.\backend\.venv\Scripts\python.exe -m unittest discover -s backend -p "test_*.py" -v
npm.cmd ci
npm.cmd run test:roles
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```

The backend and database tests use sample data. The database checks run locally without connecting to the hosted database.

## Team

CS 370, Team 11: Anthony Brunelle, Stan Stojanovich, Thiago Silva, and Tristan Fababier
