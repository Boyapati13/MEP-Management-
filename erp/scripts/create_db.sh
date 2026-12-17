#!/bin/sh
set -eu
psql --set ON_ERROR_STOP=on --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_pwd ORBIT_DB_PASSWORD
\getenv app_db ORBIT_DATABASE
CREATE ROLE orbit_app NOSUPERUSER NOCREATEDB NOCREATEROLE LOGIN PASSWORD :'app_pwd';
CREATE DATABASE :"app_db" OWNER orbit_app;
REVOKE ALL ON DATABASE :"app_db" FROM PUBLIC;
SQL
