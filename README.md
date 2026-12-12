# OneVet Network

OneVet Network is our CS 370 project. It helps veterans find support programs, see recommendations based on their needs and location, and save programs to follow up on. Each provider decides who qualifies and handles applications on its own site.

[Open OneVet Network](https://www.onevetnetwork.org/)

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
